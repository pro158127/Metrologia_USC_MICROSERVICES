import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { createServer, type Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';

test('flujos pendientes con PostgreSQL, SeaweedFS y Mailpit aislados', {
  skip: process.env.FUNC_QA_ISOLATED !== '1', timeout: 480_000,
}, async (t) => {
  assert.equal(new URL(process.env.DATABASE_URL_LOCAL!).hostname, 'qa-db');
  assert.equal(new URL(process.env.DATABASE_URL_LOCAL!).pathname, '/funcqa');
  assert.equal(new URL(process.env.REDIS_URL!).hostname, 'qa-redis');
  assert.equal(new URL(process.env.OBJECT_STORAGE_ENDPOINT!).hostname, 'qa-s3');
  assert.equal(process.env.SMTP_HOST, '127.0.0.1');
  assert.equal(process.env.SMTP_PORT, '2525');
  assert.ok(!process.env.SMTP_USER && !process.env.SMTP_PASSWORD);

  const [{ PrismaClient }, { default: Fastify }, { default: errores },
    { default: rutasRecepcion }, { default: rutasCotizacion }, { default: rutasEnvio },
    { S3Client, HeadBucketCommand, PutObjectCommand }, { PDFDocument }, { default: ExcelJS },
    { default: nodemailer }, correo, reportes, cola] = await Promise.all([
    import('@prisma/client'), import('fastify'), import('../src/plugins/error-handler.js'),
    import('../src/routes/recepciones.routes.js'), import('../src/routes/cotizaciones.routes.js'),
    import('../src/routes/envios.routes.js'), import('@aws-sdk/client-s3'), import('pdf-lib'),
    import('exceljs'), import('nodemailer'), import('../src/services/email-delivery.service.js'),
    import('../src/services/reportes.service.js'), import('../src/lib/queue/queue.js'),
  ]);
  const db = new PrismaClient();
  const s3 = new S3Client({
    endpoint: process.env.OBJECT_STORAGE_ENDPOINT, region: 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY!, secretAccessKey: process.env.OBJECT_STORAGE_SECRET_KEY! },
  });
  const bucket = process.env.OBJECT_STORAGE_BUCKET_NAME!;
  const subir = (Key: string, Body: Buffer, ContentType: string) => s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body, ContentType }));
  const relay = nodemailer.createTransport({ host: 'qa-mail', port: 1025, secure: false, ignoreTLS: true });
  const sockets = new Set<Socket>();
  const servidor = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('220 qa-relay ESMTP\r\n');
    let buffer = '', datos = false, destino = '', mensaje = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let pos: number;
      while ((pos = buffer.indexOf('\r\n')) >= 0) {
        const linea = buffer.slice(0, pos); buffer = buffer.slice(pos + 2);
        if (datos) {
          if (linea !== '.') { mensaje += linea.replace(/^\.\./, '.') + '\r\n'; continue; }
          datos = false;
          const raw = Buffer.from(mensaje); mensaje = '';
          void relay.sendMail({ envelope: { from: 'qa@metrologia.invalid', to: [destino] }, raw })
            .then(() => socket.write('250 accepted\r\n')).catch(() => socket.destroy());
        } else if (/^(EHLO|HELO)\b/i.test(linea)) socket.write('250-qa-relay\r\n250 8BITMIME\r\n');
        else if (/^RCPT TO:/i.test(linea)) {
          destino = linea.match(/<([^>]+)>/)?.[1] ?? '';
          socket.write(destino.startsWith('rechazo@') ? '550 5.1.1 rejected\r\n' : '250 OK\r\n');
        } else if (/^DATA$/i.test(linea)) { datos = true; socket.write('354 End with dot\r\n'); }
        else if (/^QUIT$/i.test(linea)) socket.end('221 bye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => servidor.listen(2525, '127.0.0.1', resolve));
  let workerLog = '';
  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/workers/plantillas.worker.ts'], {
    cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (b) => { workerLog = (workerLog + b).slice(-8000); });
  const app = Fastify();
  app.decorate('prisma', db);
  const permisos = {
    recepcion_de_equipos: { registrar: true }, cotizaciones: { enviar_al_cliente: true },
    ordenes_de_trabajo: { crear_editar: true }, entrega_y_envio: { enviar_certificados_lotes: true },
  };
  app.decorate('authenticate', async (req) => {
    req.user = { sub: '1', user: { permissions: { permisos: req.headers['x-qa-lector'] ? {} : permisos } } } as typeof req.user;
  });
  t.after(async () => {
    await app.close();
    if (worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise<void>((resolve) => worker.once('exit', () => resolve()));
    }
    for (const socket of sockets) socket.destroy();
    servidor.close(); relay.close(); s3.destroy();
    await cola.getEmailQueue().close();
    await cola.getRedisConnection().quit();
    await db.$disconnect();
  });
  await app.register(errores);
  await app.register(rutasRecepcion);
  await app.register(rutasCotizacion);
  await app.register(rutasEnvio);
  await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  const esperarEnvio = async (id: number, estado: string) => {
    const limite = Date.now() + 90_000;
    while (Date.now() < limite) {
      const envio = await db.correo_envios.findUnique({ where: { ID_ENVIO_CORREO: id } });
      if (envio?.ESTADO === estado) return envio;
      if (worker.exitCode !== null) throw new Error(workerLog);
      await esperar(500);
    }
    throw new Error('No se confirmó el estado ' + estado + '. ' + workerLog);
  };
  const rol = await db.roles.create({ data: { NOMBRE_ROL: 'QA funcional', JUSTIFICACION: 'Prueba', DIRECTRIZ_DIRECTOR: false, PERMISOS_JSON: {} } });
  const usuario = await db.usuarios.create({ data: { ID_USUARIO_AUTO_INCREMENT: 1, NOMBRE_COMPLETO: 'QA', contrase_a: 'no-login', CORREO_INSTITUCION: 'qa@qa.invalid', ID_ROL_FK: rol.ID_ROL_INCREMENT, ESTADO: true } });
  const cliente = await db.clientes.create({ data: { NIT: 'QA-FUNC', RAZON_SOCIAL: 'Cliente funcional QA', CORREO: 'inicial@qa.invalid' } });
  const pdfDoc = await PDFDocument.create(); pdfDoc.addPage();
  const pdf = Buffer.from(await pdfDoc.save());
  const libro = new ExcelJS.Workbook(); libro.addWorksheet('Sheet1').getCell('A1').value = 'QA';
  const xlsx = Buffer.from(await libro.xlsx.writeBuffer());
  await subir('qa/formato.xlsx', xlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  for (const [id, modulo] of [[1, 'COTIZACIONES'], [2, 'ORDEN_TRABAJO'], [3, 'RECEPCION']] as const) {
    const doc = await db.documentos.create({ data: { NOMBRE: 'formato.xlsx', RUTA_URL: 'qa/formato.xlsx', MIME_TYPE: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    const plantilla = await db.plantillas.create({ data: { MODULO: modulo, NOMBRE: modulo } });
    await db.version_plantillas.create({ data: {
      ID_PLANTILLA_FK: plantilla.ID_PLANTILLA, ID_DOCUMENTOS_FK: doc.ID_DOCUMENTO,
      ID_USUARIO_CREADOR_FK: usuario.ID_USUARIO_AUTO_INCREMENT, INPUT_SCHEMA: { fields: {} },
      MAPPING_CONFIG: { templateId: id, templateType: modulo, version: '1', fileRef: 'qa/formato.xlsx',
        mappings: { scalars: [], tables: [{ key: 'tabla_instrumentos_principal', sheet: 'Sheet1', startRow: 5, columns: [{ key: 'instrumento', column: 'A' }] }] } },
    } });
  }
  const cot = await db.cotizaciones.create({ data: { CODIGO_COTIZACION: 'COT-26-8100A', ID_CLIENTE_FK: cliente.ID_CLIENTE, ESTADO: 'APROBADA', MONTO_TOTAL: 200 } });
  const ot = await db.ordenes_trabajo.create({ data: { CODIGO_OT: 'OT-26-8100A', ID_COTIZACION_FK: cot.ID_COTIZACION, ID_CLIENTE_FK: cliente.ID_CLIENTE,
    SITIO_CALIBRACION: 'LABORATORIO', CORREO_CERTIFICADO: 'rechazo@qa.invalid', CORREO_FACTURA: 'factura@qa.invalid', estado: 'Certificado_aprobado', estado_pago: 'PAGADO' } });
  const rec = await db.recepciones_equipo.create({ data: { CODIGO_RECEPCION: 'REC-26-8100A', ID_COTIZACION_FK: cot.ID_COTIZACION,
    ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, SOLICITANTE: 'QA', SITIO_CALIBRACION: 'LABORATORIO', ESTADO: 'ENTREGADO' } });
  const unidades = [randomUUID(), randomUUID()];
  const instrumentos = [];
  for (let i = 0; i < 2; i++) {
    await db.orden_trabajo_detalles.create({ data: { ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO, ITEM: i + 1, INSTRUMENTO: 'Equipo QA',
      TIPO_SERVICIO: 'ACREDITADO', ID_UNIDAD_FK: unidades[i], PUNTOS_CALIBRAR: [], activacion: true, sitio_calibracion: 'LABORATORIO' } });
    instrumentos.push(await db.recepcion_equipo_detalles.create({ data: { ID_RECEPCION_FK: rec.ID_RECEPCION, ITEM: i + 1,
      INSTRUMENTO: 'Equipo QA', ID_UNIDAD_FK: unidades[i], activacion: true } }));
  }
  await db.cotizacion_detalles.create({ data: { ID_COTIZACION_FK: cot.ID_COTIZACION, EQUIPO_DESCRIPCION: 'Equipo QA',
    TIPO_SERVICIO: 'ACREDITADO', MAGNITUD: 'QA', CANTIDAD: 2, VALOR_UNITARIO: 100, VALOR_TOTAL: 200, ID_UNIDADES: unidades, sitio: 'LABORATORIO' } });
  const noCalibrable = (id: number) => app.inject({ method: 'DELETE', url: `/api/v1/recepciones/${rec.ID_RECEPCION}/instrumentos/${id}`, payload: { descripcion: 'Daño de entrada QA' } });
  const reactivar = (id: number) => app.inject({ method: 'POST', url: `/api/v1/recepciones/${rec.ID_RECEPCION}/instrumentos/${id}/reactivar` });
  const retirado = await noCalibrable(instrumentos[0].ID_INSTRUMENTO);
  assert.equal(retirado.statusCode, 200, retirado.body);
  assert.equal((await db.cotizacion_detalles.findFirstOrThrow({ where: { ID_COTIZACION_FK: cot.ID_COTIZACION } })).CANTIDAD, 1);
  const reactivado = await reactivar(instrumentos[0].ID_INSTRUMENTO);
  assert.equal(reactivado.statusCode, 200, reactivado.body);
  assert.equal((await db.recepcion_equipo_detalles.findUniqueOrThrow({ where: { ID_INSTRUMENTO: instrumentos[0].ID_INSTRUMENTO } })).activacion, true);
  assert.equal((await db.cotizacion_detalles.findFirstOrThrow({ where: { ID_COTIZACION_FK: cot.ID_COTIZACION } })).CANTIDAD, 2);
  await db.recepcion_equipo_detalles.update({ where: { ID_INSTRUMENTO: instrumentos[0].ID_INSTRUMENTO }, data: { ESTAMPILLA: 'QA-STAMP-1' } });
  assert.equal((await noCalibrable(instrumentos[0].ID_INSTRUMENTO)).statusCode, 409);
  await db.recepciones_equipo.update({ where: { ID_RECEPCION: rec.ID_RECEPCION }, data: { ESTADO: 'ENTREGADO' } });

  for (const [i, instrumento] of instrumentos.entries()) {
    const codigo = `QA-CERT-${i + 1}`, key = `certificados-generados/${codigo}.pdf`;
    await subir(key, pdf, 'application/pdf');
    const doc = await db.documentos.create({ data: { NOMBRE: codigo + '.pdf', RUTA_URL: key, MIME_TYPE: 'application/pdf' } });
    const cal = await db.calibraciones.create({ data: { ID_INSTRUMENTO_FK: instrumento.ID_INSTRUMENTO, ID_TECNICO_FK: usuario.ID_USUARIO_AUTO_INCREMENT, DATOS_TECNICOS_JSON: {} } });
    await db.certificados.create({ data: { CODIGO_CERTIFICADO: codigo, ID_CALIBRACION_FK: cal.ID_CALIBRACION, ID_DOCUMENTO_FK: doc.ID_DOCUMENTO, ESTADO_REVISION: 'APROBADO' } });
  }
  const docFactura = await db.documentos.create({ data: { NOMBRE: 'factura.pdf', RUTA_URL: 'facturas/qa.pdf', MIME_TYPE: 'application/pdf' } });
  await subir('facturas/qa.pdf', pdf, 'application/pdf');
  const factura = await db.facturas.create({ data: { NUMERO_FACTURA: 'FAC-QA-8100', ID_ORDEN_TRABAJO_FK: ot.ID_ORDEN_TRABAJO,
    ID_CLIENTE_FK: cliente.ID_CLIENTE, ID_DOCUMENTO_FK: docFactura.ID_DOCUMENTO, VALOR: 200 } });
  await subir('comprobantes/qa.pdf', pdf, 'application/pdf');
  await db.documentos.create({ data: { NOMBRE: 'comprobante.pdf', RUTA_URL: 'comprobantes/qa.pdf', MIME_TYPE: 'application/pdf', ordenPagoId: ot.ID_ORDEN_TRABAJO } });
  await db.ordenes_trabajo.update({ where: { ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO }, data: { estado: 'Certificado_aprobado' } });
  const enviar = () => app.inject({ method: 'POST', url: `/api/v1/ordenes/${ot.ID_ORDEN_TRABAJO}/enviar-certificados`, payload: {} });
  const fallo = await enviar();
  assert.equal(fallo.statusCode, 502, fallo.body);
  assert.equal((await db.ordenes_trabajo.findUniqueOrThrow({ where: { ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO } })).estado, 'Certificado_aprobado');
  const envioFactura = await db.correo_envios.findFirstOrThrow({ where: { TIPO: 'envia_factura', ID_REGISTRO: factura.ID_FACTURA } });
  assert.equal(envioFactura.ESTADO, 'ENVIADO');
  const envioCert = await db.correo_envios.findFirstOrThrow({ where: { TIPO: 'envia_certifiados', ID_REGISTRO: ot.ID_ORDEN_TRABAJO } });
  assert.equal(envioCert.ESTADO, 'FALLIDO');
  await db.ordenes_trabajo.update({ where: { ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO }, data: { CORREO_CERTIFICADO: 'certificado@qa.invalid' } });
  const enviado = await enviar();
  assert.equal(enviado.statusCode, 200, enviado.body);
  assert.equal((await db.cotizaciones.findUniqueOrThrow({ where: { ID_COTIZACION: cot.ID_COTIZACION } })).ESTADO, 'EN_SEGUIMIENTO');
  assert.equal(await db.correo_envios.count({ where: { TIPO: 'envia_factura', ID_REGISTRO: factura.ID_FACTURA } }), 1);
  const mensajes = await fetch('http://qa-mail:8025/api/v1/messages').then((r) => r.json()) as { messages: Array<{ ID: string; Subject: string }> };
  const certMail = mensajes.messages.find((m) => m.Subject.includes('Certificados de calibración') && m.Subject.includes('8100'))!;
  const detalle = await fetch('http://qa-mail:8025/api/v1/message/' + certMail.ID).then((r) => r.json()) as { Attachments: unknown[] };
  assert.equal(detalle.Attachments.length, 4);
  assert.equal(mensajes.messages.filter((m) => m.Subject.includes('FAC-QA-8100')).length, 1);

  // El envío aceptado al destinatario anterior se reenvía desde el registro de origen.
  const codigoActual = (await db.cotizaciones.findUniqueOrThrow({ where: { ID_COTIZACION: cot.ID_COTIZACION } })).CODIGO_COTIZACION;
  const keyCot = 'cotizaciones_generadas/' + codigoActual + '.pdf';
  await subir(keyCot, pdf, 'application/pdf');
  await db.documentos.create({ data: { NOMBRE: codigoActual + '.pdf', RUTA_URL: keyCot, MIME_TYPE: 'application/pdf', ID_COTIZACION_FK: cot.ID_COTIZACION } });
  await correo.enviarCorreoYEsperar({ to: 'inicial@qa.invalid', subject: 'Cotización QA', template_type: 'actualizar_cotizacion',
    context_data: { numeroCotizacion: codigoActual }, minio_links: [keyCot], id_registro: cot.ID_COTIZACION,
    id_cotizacion: cot.ID_COTIZACION, modulo_origen: 'cotizaciones', tabla_origen: 'cotizaciones', tipo_entry: 'prod' }, db);
  const original = await db.correo_envios.findFirstOrThrow({ where: { MODULO: 'cotizaciones', ID_REGISTRO: cot.ID_COTIZACION } });
  await db.clientes.update({ where: { ID_CLIENTE: cliente.ID_CLIENTE }, data: { CORREO: 'corregido@qa.invalid' } });
  const reenviar = (lector = false) => app.inject({ method: 'POST',
    url: `/api/v1/cotizaciones/${cot.ID_COTIZACION}/envios-correo/${original.ID_ENVIO_CORREO}/reenviar-destinatario`,
    headers: lector ? { 'x-qa-lector': '1' } : {}, payload: {} });
  assert.equal((await reenviar(true)).statusCode, 403);
  const nuevo = await reenviar();
  assert.equal(nuevo.statusCode, 200, nuevo.body);
  const nuevoId = nuevo.json().data.idEnvio as number;
  assert.equal((await esperarEnvio(nuevoId, 'ENVIADO')).DESTINATARIO, 'corregido@qa.invalid');
  assert.equal((await reenviar()).statusCode, 409);
  for (const [tipo, registro, cambio] of [
    ['envia_certifiados', ot.ID_ORDEN_TRABAJO, { CORREO_CERTIFICADO: 'certificado-nuevo@qa.invalid' }],
    ['envia_factura', factura.ID_FACTURA, { CORREO_FACTURA: 'factura-nueva@qa.invalid' }],
  ] as const) {
    const previo = await db.correo_envios.findFirstOrThrow({ where: { TIPO: tipo, ID_REGISTRO: registro, ESTADO: 'ENVIADO' } });
    await db.ordenes_trabajo.update({ where: { ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO }, data: cambio });
    const respuesta = await app.inject({ method: 'POST',
      url: `/api/v1/cotizaciones/${cot.ID_COTIZACION}/envios-correo/${previo.ID_ENVIO_CORREO}/reenviar-destinatario`, payload: {} });
    assert.equal(respuesta.statusCode, 200, respuesta.body);
    const reenviado = await esperarEnvio(respuesta.json().data.idEnvio, 'ENVIADO');
    assert.equal(reenviado.DESTINATARIO, Object.values(cambio)[0]);
    assert.deepEqual(reenviado.MINIO_LINKS, previo.MINIO_LINKS);
  }
  assert.ok(await db.audit_logs.count({ where: { action: 'REENVIO_CORREO_DESTINATARIO_CORREGIDO' } }));
  assert.ok(await db.audit_logs.count({ where: { details: { path: ['cambio'], equals: 'REACTIVAR_NO_CALIBRABLE' } } }));

  // Comparar varios registros y sus importes en el origen, PDF y libro descargable.
  const ot2 = await db.ordenes_trabajo.create({ data: { CODIGO_OT: 'OT-26-8200A', ID_CLIENTE_FK: cliente.ID_CLIENTE } });
  await db.facturas.create({ data: { NUMERO_FACTURA: 'FAC-QA-8200', ID_ORDEN_TRABAJO_FK: ot2.ID_ORDEN_TRABAJO, ID_CLIENTE_FK: cliente.ID_CLIENTE, VALOR: 375 } });
  const datos = await reportes.obtenerDatosReporte(db, { cliente: 'Cliente funcional QA' });
  assert.equal(datos.trazabilidad.length, 2);
  assert.equal(datos.kpis.ingresos, 575);
  assert.equal(datos.certificados.length, 2);
  const [pdfReporte, excelReporte] = await Promise.all([reportes.generarReportePdf(datos), reportes.generarReporteExcel(datos)]);
  assert.ok((await PDFDocument.load(pdfReporte)).getPageCount() >= 2);
  const resultadoExcel = new ExcelJS.Workbook();
  await resultadoExcel.xlsx.load(excelReporte as any);
  const filas = resultadoExcel.getWorksheet('Trazabilidad')!.getSheetValues().filter(Boolean);
  assert.ok(filas.some((f) => Array.isArray(f) && f.includes('FAC-QA-8100') && f.includes(200)));
  assert.ok(filas.some((f) => Array.isArray(f) && f.includes('FAC-QA-8200') && f.includes(375)));
});
