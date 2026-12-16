// Verify OT observations persist through the consolidated edit API on the
// synthetic order created in isolated QA. No application logic is changed.
const crypto = require('node:crypto');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const prisma = new PrismaClient();
const quoteCode = 'COT-26-0004A';

function makeJwt(payload, secret) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });
  const input = `${head}.${body}`;
  return `${input}.${crypto.createHmac('sha256', secret).update(input).digest('base64url')}`;
}

async function main() {
  const [quote, users] = await Promise.all([
    prisma.cotizaciones.findUnique({ where: { CODIGO_COTIZACION: quoteCode }, select: { ID_COTIZACION: true } }),
    prisma.usuarios.findMany({ where: { ESTADO: true, elminado: false }, include: { roles: true } }),
  ]);
  const order = quote ? await prisma.ordenes_trabajo.findFirst({
    where: { ID_COTIZACION_FK: quote.ID_COTIZACION, VIGENTE: true },
    include: { orden_trabajo_detalles: { where: { OR: [{ activacion: true }, { activacion: null }] } } },
  }) : null;
  const director = users.find((row) => row.roles?.NOMBRE_ROL === 'Director Técnico');
  if (!order || !director || order.orden_trabajo_detalles.length === 0) throw new Error('No hay OT sintética activa o Director QA.');
  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const token = makeJwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
    user: { permissions: { permisos: permissions?.permisos ?? {} } },
  }, process.env.AUTH_SECRET);
  const observations = `QA observaciones verificadas ${Date.now()}`;
  const body = {
    codigoActual: order.CODIGO_OT,
    observaciones: observations,
    razonSocialCert: order.Razon_social,
    nitCert: order.NIT,
    correoCertificados: order.CORREO_CERTIFICADO,
    direccionCert: order.dirrecion,
    ciudadCert: order.ciudad,
    correoFactura: order.CORREO_FACTURA,
    responsableUsc: order.RESPONSABLE,
    fechaDiligenciamiento: order.FECHA_CALIBRACION_DILIGENCIAMENTO?.toISOString() ?? null,
    fechaCalibracion: order.FECHA_CALIBRACION?.toISOString().slice(0, 10) ?? null,
    horaCalibracion: (order.HORA_CALIBRACION ?? order.hora)?.toISOString().slice(11, 16) ?? null,
    lugarCalibracion: order.SITIO_CALIBRACION ?? 'LABORATORIO',
    personaContactar: order.PERSONA_CONTACTO,
    fechaLimiteFacturacion: order.FECHA_LIMITE_FACTURACION?.toISOString().slice(0, 10) ?? null,
    telefonoCalibracion: order.TELEFONO_CONTACTO,
    estadoOrden: order.estado ?? '',
    instrumentos: order.orden_trabajo_detalles.map((item) => ({
      idDetalle: item.ID_DETALLE,
      item: item.ITEM,
      tipoServicio: item.TIPO_SERVICIO,
      instrumento: item.INSTRUMENTO,
      fabricante: item.FABRICANTE,
      modelo: item.MODELO,
      serie: item.SERIE,
      codigoInventario: item.CODIGO_INVENTARIO,
      ubicacion: item.UBICACION,
      puntosCalibrar: item.PUNTOS_CALIBRAR,
      unidad: item.UNIDAD,
      intervaloRango: item.INTERVALO_RANGO,
      resolucion: item.RESOLUCION,
      declaracionConformidad: item.DECLARACION_CONFORMIDAD,
      limiteControlEMC: item.LIMITE_CONTROL_EMC,
      docEspecificacion: item.DOC_ESPECIFICACION,
      reglaDecision: item.REGLA_DECISION,
      asignado: item.asignado ?? 0,
    })),
  };
  const response = await fetch(`http://127.0.0.1:3001/api/v1/ordenes/${order.ID_ORDEN_TRABAJO}/consolidar`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await response.text();
  const after = await prisma.ordenes_trabajo.findUnique({
    where: { ID_ORDEN_TRABAJO: order.ID_ORDEN_TRABAJO },
    select: { CODIGO_OT: true, VERSION: true, OBSERVACIONES: true },
  });
  const activeDetails = await prisma.orden_trabajo_detalles.count({
    where: { ID_ORDEN_TRABAJO_FK: order.ID_ORDEN_TRABAJO, OR: [{ activacion: true }, { activacion: null }] },
  });
  if (response.status !== 200 || after?.OBSERVACIONES !== observations || after.VERSION <= order.VERSION || activeDetails !== order.orden_trabajo_detalles.length) {
    throw new Error(`http=${response.status} observationSaved=${after?.OBSERVACIONES === observations} versioned=${after?.VERSION > order.VERSION} detailCount=${activeDetails}`);
  }
  console.log(`QA-OT-OBS-01 http=${response.status} version=${order.VERSION}->${after.VERSION} details=${activeDetails} observationPersisted=true`);
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-OT-OBS-01 failed: ${error.message}`);
  process.exitCode = 1;
});
