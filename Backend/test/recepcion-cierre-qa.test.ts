import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

// Ejecutar solo en la red desechable de QA, con plantillas operativas cargadas.
test('completa la recepción tras aprobar el certificado y explica el bloqueo de seguimiento', {
  skip: process.env.OT_QA_ISOLATED !== '1', timeout: 180_000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL_LOCAL ?? '');
  assert.equal(url.hostname, 'qa-db');
  assert.equal(url.pathname, '/otqa');
  const [{ PrismaClient }, { default: Fastify }, { default: recepciones }, { default: cotizaciones }, { default: errores }] = await Promise.all([
    import('@prisma/client'), import('fastify'), import('../src/routes/recepciones.routes.js'),
    import('../src/routes/cotizaciones.routes.js'), import('../src/plugins/error-handler.js'),
  ]);
  const db = new PrismaClient();
  const sufijo = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const consecutivo = BigInt('0x' + sufijo).toString();
  const anio = new Intl.DateTimeFormat('en', { year: '2-digit', timeZone: 'America/Bogota' }).format(new Date());
  const codigoOt = `OT-${anio}-${consecutivo}A`;
  const estampilla = 'QA-' + sufijo;
  const app = Fastify();
  app.decorate('prisma', db);
  app.decorate('authenticate', async (request) => {
    request.user = { sub: '1', user: { permissions: { permisos: {
      recepcion_de_equipos: { registrar: true }, cotizaciones: { crear_editar: true },
    } } } } as typeof request.user;
  });
  try {
    await app.register(errores);
    await app.register(recepciones);
    await app.register(cotizaciones);
    const usuario = await db.usuarios.findFirstOrThrow();
    const cliente = await db.clientes.findFirstOrThrow();
    const cot = await db.cotizaciones.create({ data: {
      CODIGO_COTIZACION: `COT-${anio}-${consecutivo}A`, ID_CLIENTE_FK: cliente.ID_CLIENTE, ESTADO: 'APROBADA',
    } });
    const ot = await db.ordenes_trabajo.create({ data: {
      CODIGO_OT: codigoOt, ID_COTIZACION_FK: cot.ID_COTIZACION, ID_CLIENTE_FK: cliente.ID_CLIENTE,
      estado: 'Certificado_aprobado', SITIO_CALIBRACION: 'LABORATORIO',
    } });
    const unidad = randomUUID();
    await db.orden_trabajo_detalles.create({ data: {
      ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, ID_UNIDAD_FK: unidad, ITEM: 1,
      INSTRUMENTO: 'Balanza QA', TIPO_SERVICIO: 'ACREDITADO', activacion: true,
    } });
    const rec = await db.recepciones_equipo.create({ data: {
      CODIGO_RECEPCION: `REC-${anio}-${consecutivo}A`, ID_COTIZACION_FK: cot.ID_COTIZACION,
      ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, SOLICITANTE: 'Cliente QA',
      FECHA_RECEPCION: new Date('2026-12-10T00:00:00Z'), ESTADO: 'BORRADOR',
    } });
    const estadoIBC = { entrada: { E: true, T: true, D: true, A: true }, salida: {} };
    const instrumento = await db.recepcion_equipo_detalles.create({ data: {
      ID_RECEPCION_FK: rec.ID_RECEPCION, ID_UNIDAD_FK: unidad, ITEM: 1,
      INSTRUMENTO: 'Balanza QA', ESTAMPILLA: estampilla, ESTADO_IBC: estadoIBC, activacion: true,
    } });
    const cal = await db.calibraciones.create({ data: {
      ID_INSTRUMENTO_FK: instrumento.ID_INSTRUMENTO, ID_TECNICO_FK: usuario.ID_USUARIO_AUTO_INCREMENT, DATOS_TECNICOS_JSON: {},
    } });
    const doc = await db.documentos.create({ data: { NOMBRE: 'CERT-' + sufijo + '.pdf', RUTA_URL: 'qa/CERT-' + sufijo + '.pdf', MIME_TYPE: 'application/pdf' } });
    await db.certificados.create({ data: {
      CODIGO_CERTIFICADO: 'CERT-' + sufijo, ID_CALIBRACION_FK: cal.ID_CALIBRACION,
      ID_DOCUMENTO_FK: doc.ID_DOCUMENTO, ESTADO_REVISION: 'APROBADO', REVISADO_AT: new Date(),
    } });
    const bloqueo = await app.inject({ method: 'PATCH', url: `/api/v1/cotizaciones/${cot.ID_COTIZACION}/estado`,
      payload: { nuevoEstado: 'EN_SEGUIMIENTO' } });
    assert.equal(bloqueo.statusCode, 409, bloqueo.body);
    assert.ok(bloqueo.body.includes(codigoOt));
    const guardado = await app.inject({ method: 'PUT', url: `/api/v1/recepciones/${rec.ID_RECEPCION}`, payload: {
      codigoRecepcionActual: rec.CODIGO_RECEPCION, solicitante: rec.SOLICITANTE,
      fechaRecepcion: '2026-12-10', fechaSalida: '2026-12-15', nombreEmpaca: 'QA', nombreRecibeServicio: 'Cliente QA',
      instrumentos: [{ idInstrumento: instrumento.ID_INSTRUMENTO, instrumento: 'Balanza QA', tipoServicio: 'ACREDITADO',
        marca: 'Marca QA', modelo: 'M1', serie: 'S1', codigoInventario: 'INV-1', resolucion: '0.1',
        estampilla, estadoIBC }],
    } });
    assert.equal(guardado.statusCode, 200, guardado.body);
    const actualizado = await db.recepcion_equipo_detalles.findUniqueOrThrow({ where: { ID_INSTRUMENTO: instrumento.ID_INSTRUMENTO } });
    assert.equal(actualizado.MODELO, 'M1');
    assert.equal(actualizado.SERIE, 'S1');
    assert.equal(actualizado.ESTAMPILLA, estampilla);
    assert.equal(await db.certificados.count({ where: { ID_CALIBRACION_FK: cal.ID_CALIBRACION, ESTADO_REVISION: 'APROBADO' } }), 1);
    const otDetalle = await db.orden_trabajo_detalles.findFirstOrThrow({ where: { ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, ID_UNIDAD_FK: unidad } });
    assert.equal(otDetalle.MODELO, 'M1');
    assert.ok(await db.audit_logs.count({ where: { tableName: 'recepciones_equipo', action: 'UPDATE', recordId: String(rec.ID_RECEPCION) } }));
  } finally {
    await app.close();
    await db.$disconnect();
  }
});
