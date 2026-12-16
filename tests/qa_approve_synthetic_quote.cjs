// Exercise the public approval link for the already-sent synthetic QA quote.
// Requires the isolated QA DB and its QA-only AUTH_SECRET. Never prints token.
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const prisma = new PrismaClient();
const quoteCode = 'COT-26-0004A';

async function main() {
  const quote = await prisma.cotizaciones.findUnique({
    where: { CODIGO_COTIZACION: quoteCode },
    select: { ID_COTIZACION: true, ESTADO: true },
  });
  if (!quote || quote.ESTADO !== 'ENVIADA') throw new Error('La cotización sintética no está en estado ENVIADA.');

  const mail = await prisma.correo_envios.findFirst({
    where: { ID_COTIZACION_FK: quote.ID_COTIZACION, ESTADO: 'ENVIADO' },
    orderBy: { CREATED_AT: 'desc' },
    select: { CONTEXTO: true },
  });
  const context = mail?.CONTEXTO;
  if (!context || context.numeroCotizacion !== quoteCode || typeof context.linkAprobacion !== 'string') {
    throw new Error('No se encontró el enlace de aprobación del correo sintético.');
  }
  const token = new URL(context.linkAprobacion).searchParams.get('token');
  if (!token) throw new Error('El enlace no contiene token.');

  const response = await fetch(`http://127.0.0.1:3001/api/v1/cotizaciones/aprobar?token=${encodeURIComponent(token)}`);
  const html = await response.text();
  if (response.status !== 200 || !html.includes('Cotización aprobada')) {
    throw new Error(`approval-response=${response.status}`);
  }

  const [after, ots, receptions] = await Promise.all([
    prisma.cotizaciones.findUnique({ where: { ID_COTIZACION: quote.ID_COTIZACION }, select: { ESTADO: true } }),
    prisma.ordenes_trabajo.count({ where: { ID_COTIZACION_FK: quote.ID_COTIZACION } }),
    prisma.recepciones_equipo.count({ where: { ID_COTIZACION_FK: quote.ID_COTIZACION } }),
  ]);
  if (after?.ESTADO !== 'APROBADA' || ots < 1 || receptions < 1) {
    throw new Error(`persisted-state-invalid state=${after?.ESTADO ?? 'missing'} ots=${ots} receptions=${receptions}`);
  }
  console.log(`QA-COT-APPROVAL-01 http=${response.status} state=APROBADA ots=${ots} receptions=${receptions}`);
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-COT-APPROVAL-01 failed: ${error.message}`);
  process.exitCode = 1;
});
