// Download the generated QA receipt PDF through the authenticated app route.
// Writes only the synthetic QA document to /tmp inside the backend container.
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
  const receipt = await prisma.recepciones_equipo.findFirst({
    where: { ID_COTIZACION_FK: quote?.ID_COTIZACION, VIGENTE: true },
    include: { documentos: { where: { MIME_TYPE: 'application/pdf' }, orderBy: { CREATED_AT: 'desc' }, take: 1 } },
  });
  const document = receipt?.documentos[0];
  if (!receipt || !document) throw new Error('No se encontró PDF de la recepción sintética.');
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
  const response = await fetch(`http://127.0.0.1:3001/api/v1/documentos/ver/${encodeURIComponent(document.RUTA_URL)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
    throw new Error(`download=${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('invalid-pdf-signature');
  const destination = '/tmp/qa_receipt_date.pdf';
  await fs.writeFile(destination, bytes, { mode: 0o600 });
  console.log(`QA-REC-PDF-01 status=${response.status} bytes=${bytes.length} sha256=${crypto.createHash('sha256').update(bytes).digest('hex')} saved=${destination}`);
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-REC-PDF-01 failed: ${error.message}`);
  process.exitCode = 1;
});
