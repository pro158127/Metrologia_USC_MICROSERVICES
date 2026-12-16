// Update the generated QA receipt through its API and verify the stored date.
// This fixture uses only the isolated QA project and QA-only AUTH_SECRET.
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
    prisma.cotizaciones.findUnique({ where: { CODIGO_COTIZACION: quoteCode }, select: { ID_COTIZACION: true, ESTADO: true } }),
    prisma.usuarios.findMany({ where: { ESTADO: true, elminado: false }, include: { roles: true } }),
  ]);
  if (quote?.ESTADO !== 'APROBADA') throw new Error('La cotización QA no está aprobada.');
  const director = users.find((row) => row.roles?.NOMBRE_ROL === 'Director Técnico');
  if (!director) throw new Error('No hay Director QA activo.');
  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const token = makeJwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
    email: director.CORREO_INSTITUCION,
    name: director.NOMBRE_COMPLETO,
    role: director.roles.NOMBRE_ROL,
    user: {
      id: String(director.ID_USUARIO_AUTO_INCREMENT),
      email: director.CORREO_INSTITUCION,
      nombreCompleto: director.NOMBRE_COMPLETO,
      permissions: { permisos: permissions?.permisos ?? {} },
    },
  }, process.env.AUTH_SECRET);

  const receipt = await prisma.recepciones_equipo.findFirst({
    where: { ID_COTIZACION_FK: quote.ID_COTIZACION, VIGENTE: true, activacion: true },
    include: { recepcion_equipo_detalles: { where: { OR: [{ activacion: true }, { activacion: null }] }, orderBy: { ITEM: 'asc' } }, ordenes_trabajo: { include: { orden_trabajo_detalles: true } } },
  });
  if (!receipt || receipt.recepcion_equipo_detalles.length === 0) throw new Error('Recepción QA sin instrumentos activos.');

  const requestedDate = '2026-12-11T14:35:00-05:00';
  const otDetails = receipt.ordenes_trabajo?.orden_trabajo_detalles ?? [];
  const body = {
    codigoRecepcionActual: receipt.CODIGO_RECEPCION,
    idCliente: null,
    solicitante: receipt.SOLICITANTE,
    nombreEntrega: receipt.NOMBRE_ENTREGA,
    sitioCalibracion: receipt.SITIO_CALIBRACION,
    fechaRecepcion: receipt.FECHA_RECEPCION.toISOString(),
    fechaSalida: requestedDate,
    nombreRecibe: receipt.NOMBRE_RECIBE,
    nombreEmpaca: receipt.NOMBRE_EMPACA,
    accesorios: receipt.ACCESORIOS,
    pruebasCompletas: receipt.PRUEBAS_COMPLETAS,
    observacionesPruebas: receipt.OBSERVACIONES_PRUEBAS,
    nombreCalibra: receipt.NOMBRE_CALIBRA,
    nombreRecibeServicio: receipt.NOMBRE_RECIBE_SERVICIO,
    instrumentos: receipt.recepcion_equipo_detalles.map((item) => {
      const otItem = otDetails.find((detail) => detail.ID_UNIDAD_FK === item.ID_UNIDAD_FK);
      return {
        idInstrumento: item.ID_INSTRUMENTO,
        idUnidad: item.ID_UNIDAD_FK,
        item: item.ITEM,
        instrumento: item.INSTRUMENTO,
        tipoServicio: otItem?.TIPO_SERVICIO,
        marca: item.MARCA,
        modelo: item.MODELO,
        serie: item.SERIE,
        codigoInventario: item.CODIGO_INVENTARIO,
        resolucion: item.RESOLUCION,
        sensorInt: item.TIPO_SENSOR_TEMP_init ?? false,
        sensorExt: item.TIPO_SENSOR_TEMP_ext ?? false,
        estampilla: item.ESTAMPILLA,
        observaciones: item.OBSERVACIONES,
        estadoIBC: item.ESTADO_IBC ?? undefined,
      };
    }),
  };

  const response = await fetch(`http://127.0.0.1:3001/api/v1/recepciones/${receipt.ID_RECEPCION}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await response.text();
  const saved = await prisma.recepciones_equipo.findUnique({
    where: { ID_RECEPCION: receipt.ID_RECEPCION },
    select: { FECHA_SALIDA: true, VERSION: true },
  });
  const expected = new Date(requestedDate).getTime();
  if (response.status !== 200 || saved?.FECHA_SALIDA?.getTime() !== expected) {
    throw new Error(`update=${response.status} datePersisted=${Boolean(saved?.FECHA_SALIDA)}`);
  }
  console.log(`QA-REC-DATE-01 http=${response.status} persistedIso=${saved.FECHA_SALIDA.toISOString()} version=${saved.VERSION}`);
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-REC-DATE-01 failed: ${error.message}`);
  process.exitCode = 1;
});
