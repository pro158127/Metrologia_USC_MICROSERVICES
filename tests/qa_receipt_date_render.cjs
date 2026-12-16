// Add the missing date field to the synthetic receipt template fixture through
// its API, regenerate the receipt, and save the resulting PDF for text review.
// This changes only QA fixture metadata and uses the isolated QA project.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const prisma = new PrismaClient();

function makeJwt(payload, secret) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });
  const input = `${head}.${body}`;
  return `${input}.${crypto.createHmac('sha256', secret).update(input).digest('base64url')}`;
}

async function main() {
  const quote = await prisma.cotizaciones.findUnique({ where: { CODIGO_COTIZACION: 'COT-26-0004A' }, select: { ID_COTIZACION: true } });
  const receipt = await prisma.recepciones_equipo.findFirst({ where: { ID_COTIZACION_FK: quote?.ID_COTIZACION, VIGENTE: true } });
  const version = await prisma.version_plantillas.findUnique({ where: { ID_VERSION_PLANTILLA: 3 }, include: { documentos: true } });
  if (!receipt || !version?.MAPPING_CONFIG) throw new Error('Falta recepción o plantilla QA.');
  const users = await prisma.usuarios.findMany({ where: { ESTADO: true, elminado: false }, include: { roles: true } });
  const director = users.find((row) => row.roles?.NOMBRE_ROL === 'Director Técnico');
  if (!director) throw new Error('No hay Director QA activo.');
  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const token = makeJwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
    user: { permissions: { permisos: permissions?.permisos ?? {} } },
  }, process.env.AUTH_SECRET);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  if (!version.documentos) throw new Error('La plantilla QA no tiene archivo asociado.');
  const templateResponse = await fetch(`http://127.0.0.1:3001/api/v1/documentos/ver/${encodeURIComponent(version.documentos.RUTA_URL)}`, { headers });
  if (!templateResponse.ok) throw new Error(`template-download=${templateResponse.status}`);
  await fs.writeFile('/tmp/qa_receipt_template.xlsx', Buffer.from(await templateResponse.arrayBuffer()), { mode: 0o600 });

  const mapping = version.MAPPING_CONFIG;
  mapping.mappings.scalars = mapping.mappings.scalars.filter((item) => item.key !== 'fecha_salida');
  // A2 is inside the fixture's print range and above the table (whose rows
  // start at 3); B5 was deliberately tested first and was cleared by the table.
  mapping.mappings.scalars.push({ key: 'fecha_salida', cell: 'A2', sheet: 'Hoja1', dataType: 'string' });
  const mappingResponse = await fetch('http://127.0.0.1:3001/api/v1/plantillas/version/3/mapping', {
    method: 'PUT', headers, body: JSON.stringify({ version: version.VERSION, mappingConfig: mapping }),
  });
  await mappingResponse.text();
  if (!mappingResponse.ok) throw new Error(`mapping=${mappingResponse.status}`);

  const jobResponse = await fetch('http://127.0.0.1:3001/api/v1/plantillas/generar-excel', {
    method: 'POST', headers,
    body: JSON.stringify({
      tipo: 3,
      id_registro: receipt.ID_RECEPCION,
      tipo_entry: 'prod',
      action: 'rec_update',
      force_regenerate: true,
      id_usuario: director.ID_USUARIO_AUTO_INCREMENT,
      codigo_actual: receipt.CODIGO_RECEPCION,
    }),
  });
  const queued = await jobResponse.json();
  if (jobResponse.status !== 202 || !queued.id_job) throw new Error(`generation-enqueue=${jobResponse.status}`);

  let status = 'PENDING';
  for (let i = 0; i < 40; i += 1) {
    const job = await prisma.quote.findUnique({ where: { id: queued.id_job }, select: { status: true } });
    status = job?.status ?? 'MISSING';
    if (status === 'COMPLETED' || status === 'FAILED' || status === 'MISSING') break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (status !== 'COMPLETED') throw new Error(`generation-status=${status}`);

  const document = await prisma.documentos.findFirst({
    where: { ID_RECEPCION_FK: receipt.ID_RECEPCION, MIME_TYPE: 'application/pdf' },
    orderBy: { CREATED_AT: 'desc' },
  });
  if (!document) throw new Error('No hay PDF de recepción generado.');
  const pdf = await fetch(`http://127.0.0.1:3001/api/v1/documentos/ver/${encodeURIComponent(document.RUTA_URL)}`, { headers });
  if (!pdf.ok) throw new Error(`pdf-download=${pdf.status}`);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('invalid-pdf-signature');
  await fs.writeFile('/tmp/qa_receipt_date_mapped.pdf', bytes, { mode: 0o600 });
  console.log(`QA-REC-DATE-RENDER-01 mapping=${mappingResponse.status} queued=${jobResponse.status} job=${status} pdfBytes=${bytes.length} sha256=${crypto.createHash('sha256').update(bytes).digest('hex')}`);
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-REC-DATE-RENDER-01 failed: ${error.message}`);
  process.exitCode = 1;
});
