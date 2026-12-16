import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { createServer, type Socket } from 'node:net';
import { setTimeout as esperar } from 'node:timers/promises';

// Solo se habilita en la red Docker desechable descrita en la guía de QA.
test('aviso de OT principal, recuperación y reenvío con Mailpit', {
  skip: process.env.OT_QA_ISOLATED !== '1', timeout: 360_000,
}, async (t) => {
  const dbUrl = new URL(process.env.DATABASE_URL_LOCAL ?? '');
  assert.equal(dbUrl.hostname, 'qa-db');
  assert.equal(dbUrl.pathname, '/otqa');
  assert.equal(new URL(process.env.REDIS_URL ?? '').hostname, 'qa-redis');
  assert.equal(new URL(process.env.OBJECT_STORAGE_ENDPOINT ?? '').hostname, 'qa-s3');
  assert.equal(process.env.SMTP_HOST, '127.0.0.1');
  assert.equal(process.env.SMTP_PORT, '2525');
  assert.ok(!process.env.SMTP_USER && !process.env.SMTP_PASSWORD);

  const [{ PrismaClient }, { default: Fastify }, { default: rutas }, { default: errores },
    { S3Client, HeadBucketCommand, PutObjectCommand }, { default: Excel }, { default: nodemailer }] = await Promise.all([
    import('@prisma/client'), import('fastify'), import('../src/routes/ordenes.routes.js'),
    import('../src/plugins/error-handler.js'), import('@aws-sdk/client-s3'), import('exceljs'), import('nodemailer'),
  ]);
  const { getEmailQueue, getRedisConnection } = await import('../src/lib/queue/queue.js');
  const db = new PrismaClient();
  const s3 = new S3Client({
    endpoint: process.env.OBJECT_STORAGE_ENDPOINT, region: 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY!, secretAccessKey: process.env.OBJECT_STORAGE_SECRET_KEY! },
  });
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
          const receptor = destino;
          const raw = Buffer.from(mensaje); mensaje = '';
          void relay.sendMail({ envelope: { from: 'qa@metrologia.invalid', to: [receptor] }, raw })
            .then(() => receptor === 'incierto@qa.invalid' ? socket.destroy() : socket.write('250 accepted\r\n'))
            .catch(() => socket.destroy());
        } else if (/^(EHLO|HELO)\b/i.test(linea)) socket.write('250-qa-relay\r\n250 8BITMIME\r\n');
        else if (/^RCPT TO:/i.test(linea)) {
          destino = linea.match(/<([^>]+)>/)?.[1] ?? '';
          socket.write(destino === 'rechazo@qa.invalid' ? '550 5.1.1 rejected\r\n' : '250 OK\r\n');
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
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (b) => { workerLog = (workerLog + b).slice(-12000); });
  const app = Fastify();
  app.decorate('prisma', db);
  app.decorate('authenticate', async (request) => {
    const rol = request.headers['x-qa-role'];
    request.user = { sub: request.headers['x-qa-user'] === '3' ? '3' : '1', user: { permissions: { permisos: {
      ordenes_de_trabajo: { ver_listado: true, crear_editar: rol === 'editor', asignar_tecnico: rol === 'editor' },
    } } } } as typeof request.user;
    if (!rol) throw new Error('Se requiere rol QA');
  });
  await app.register(errores);
  await app.register(rutas);
  t.after(async () => {
    await app.close();
    if (worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        if (worker.exitCode !== null) resolve();
        else worker.once('exit', () => resolve());
      });
    }
    for (const socket of sockets) socket.destroy();
    servidor.close(); relay.close(); s3.destroy();
    await getEmailQueue().close();
    await getRedisConnection().quit();
    await db.$disconnect();
  });
  const esperarHasta = async <T>(leer: () => Promise<T | null | false>, etiqueta: string): Promise<T> => {
    const limite = Date.now() + 75_000;
    while (Date.now() < limite) {
      const valor = await leer();
      if (valor !== null && valor !== false) return valor;
      if (worker.exitCode !== null) throw new Error(`Worker terminó durante ${etiqueta}: ${workerLog}`);
      await esperar(800);
    }
    throw new Error(`Tiempo agotado en ${etiqueta}: ${workerLog}`);
  };
  // El bucket lo aprovisiona una identidad bootstrap independiente.
  await s3.send(new HeadBucketCommand({ Bucket: 'qa-docs' }));
  const libro = new Excel.Workbook();
  const hoja = libro.addWorksheet('Sheet1'); hoja.getCell('A1').value = 'Formato QA';
  const contenido = Buffer.from(await libro.xlsx.writeBuffer());
  const subir = (key: string) => s3.send(new PutObjectCommand({ Bucket: 'qa-docs', Key: key, Body: contenido }));
  await subir('qa/formato.xlsx');
  const rol = await db.roles.create({ data: { NOMBRE_ROL: 'QA', JUSTIFICACION: 'QA aislado', DIRECTRIZ_DIRECTOR: false, PERMISOS_JSON: {} } });
  const usuario = await db.usuarios.create({ data: { ID_USUARIO_AUTO_INCREMENT: 1, NOMBRE_COMPLETO: 'QA', contrase_a: 'no-login', CORREO_INSTITUCION: 'qa@qa.invalid', ID_ROL_FK: rol.ID_ROL_INCREMENT, ESTADO: true } });
  const cliente = await db.clientes.create({ data: { NIT: 'QA-OT', RAZON_SOCIAL: 'Cliente QA', CORREO: 'rechazo@qa.invalid' } });
  for (const [modulo, id] of [['ORDEN_TRABAJO', 2], ['RECEPCION', 3]] as const) {
    const documento = await db.documentos.create({ data: { NOMBRE: 'formato.xlsx', RUTA_URL: 'qa/formato.xlsx', MIME_TYPE: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    const plantilla = await db.plantillas.create({ data: { MODULO: modulo, NOMBRE: modulo } });
    await db.version_plantillas.create({ data: {
      ID_PLANTILLA_FK: plantilla.ID_PLANTILLA, ID_DOCUMENTOS_FK: documento.ID_DOCUMENTO,
      ID_USUARIO_CREADOR_FK: usuario.ID_USUARIO_AUTO_INCREMENT, INPUT_SCHEMA: { fields: {} },
      MAPPING_CONFIG: { templateId: id, templateType: modulo, version: '1', fileRef: 'qa/formato.xlsx',
        mappings: { scalars: [], tables: [{ key: id === 2 ? 'tabla_instrumentos_principal' : 'tabla_instrumentos_principal',
          sheet: 'Sheet1', startRow: 5, columns: [{ key: 'instrumento', column: 'A' }, { key: 'modelo', column: 'B' }] }] } },
    } });
  }
  const crearFamilia = async (base: number, sitios: Array<'LABORATORIO' | 'CLIENTE' | 'INTERNO_USC'>) => {
    const cot = await db.cotizaciones.create({ data: { CODIGO_COTIZACION: `COT-26-${String(base).padStart(4, '0')}A`, ID_CLIENTE_FK: cliente.ID_CLIENTE, ESTADO: 'APROBADA' } });
    const comun = { ID_COTIZACION_FK: cot.ID_COTIZACION, ID_CLIENTE_FK: cliente.ID_CLIENTE };
    const maestra = await db.ordenes_trabajo.create({ data: { ...comun, CODIGO_OT: `OT-26-${String(base).padStart(4, '0')}A`, SITIO_CALIBRACION: sitios.length > 1 ? null : sitios[0] } });
    const hijas: Array<{ id: number; unidad: string; detalle: number; recepcion: number }> = [];
    for (const [i, sitio] of sitios.entries()) {
      const orden = sitios.length === 1 ? maestra : await db.ordenes_trabajo.create({ data: {
        ...comun, CODIGO_OT: `OT-26-${String(base + i + 1).padStart(4, '0')}A`, ID_OT_PADRE_FK: maestra.ID_ORDEN_TRABAJO, SITIO_CALIBRACION: sitio,
      } });
      const unidad = `00000000-0000-4000-8000-${String(base * 10 + i).padStart(12, '0')}`;
      const campos = { INSTRUMENTO: `Equipo ${i}`, TIPO_SERVICIO: 'ACREDITADO', FABRICANTE: 'Marca QA',
        MODELO: 'Modelo A', PUNTOS_CALIBRAR: [], ID_UNIDAD_FK: unidad, activacion: true, sitio_calibracion: sitio };
      const detalle = await db.orden_trabajo_detalles.create({ data: { ...campos, ITEM: 1, ID_ORDEN_TRABAJO_FK: orden.ID_ORDEN_TRABAJO } });
      if (sitios.length > 1) await db.orden_trabajo_detalles.create({ data: { ...campos, ITEM: i + 1, ID_ORDEN_TRABAJO_FK: maestra.ID_ORDEN_TRABAJO } });
      const rec = await db.recepciones_equipo.create({ data: { CODIGO_RECEPCION: `REC-26-${String(base + i).padStart(4, '0')}A`,
        ID_COTIZACION_FK: cot.ID_COTIZACION, ID_ORDEN_TRABAJO_FK: orden.ID_ORDEN_TRABAJO, SOLICITANTE: 'QA', SITIO_CALIBRACION: sitio } });
      await db.recepcion_equipo_detalles.create({ data: { ID_RECEPCION_FK: rec.ID_RECEPCION, ITEM: 1, INSTRUMENTO: campos.INSTRUMENTO,
        MARCA: campos.FABRICANTE, MODELO: campos.MODELO, ID_UNIDAD_FK: unidad, activacion: true } });
      hijas.push({ id: orden.ID_ORDEN_TRABAJO, unidad, detalle: detalle.ID_DETALLE, recepcion: rec.ID_RECEPCION });
    }
    return { maestra: maestra.ID_ORDEN_TRABAJO, hijas };
  };
  const guardar = async (id: number, notificar: boolean, modelo: string, rol = 'editor', asignado?: number,
    versionLeida?: string, usuarioEditor = '1') => {
    const ot = await db.ordenes_trabajo.findUniqueOrThrow({ where: { ID_ORDEN_TRABAJO: id }, include: {
      orden_trabajo_detalles: { where: { activacion: true }, orderBy: { ITEM: 'asc' } },
    } });
    const instrumentos = ot.orden_trabajo_detalles.map((d) => ({
      idDetalle: d.ID_DETALLE, item: d.ITEM, tipoServicio: d.TIPO_SERVICIO, instrumento: d.INSTRUMENTO,
      fabricante: d.FABRICANTE, modelo, serie: d.SERIE, codigoInventario: d.CODIGO_INVENTARIO,
      ubicacion: d.UBICACION, puntosCalibrar: d.PUNTOS_CALIBRAR, unidad: d.UNIDAD, intervaloRango: d.INTERVALO_RANGO,
      resolucion: d.RESOLUCION, declaracionConformidad: d.DECLARACION_CONFORMIDAD, limiteControlEMC: d.LIMITE_CONTROL_EMC,
      docEspecificacion: d.DOC_ESPECIFICACION, reglaDecision: d.REGLA_DECISION, asignado: asignado ?? d.asignado ?? 0,
    }));
    return app.inject({ method: 'PUT', url: `/api/v1/ordenes/${id}/consolidar`, headers: { 'x-qa-role': rol, 'x-qa-user': usuarioEditor },
      payload: { codigoActual: versionLeida ?? ot.CODIGO_OT, notificarCliente: notificar, instrumentos, responsableUsc: null,
        fechaDiligenciamiento: null, lugarCalibracion: '' } });
  };
  const historial = async (id: number) => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/ordenes/${id}/historial-correo`, headers: { 'x-qa-role': 'editor' } });
    assert.equal(r.statusCode, 200, r.body); return r.json().data;
  };
  const accion = (id: number, envio: number, modo: string, confirmar = false, rol = 'editor') =>
    app.inject({ method: 'POST', url: `/api/v1/ordenes/${id}/historial-correo/${envio}/${modo}`,
      headers: { 'x-qa-role': rol }, payload: { confirmar } });
  const esperarEstado = async (id: number, estado: string) => {
    let ultimoEstado: unknown;
    try {
      return await esperarHasta(async () => {
        const h = await historial(id);
        const actual = h.envios[0]?.estado ?? 'SIN_ENVIO';
        if (actual !== ultimoEstado) console.log('[QA] estado de correo', { id, esperado: estado, actual });
        ultimoEstado = actual;
        return ultimoEstado === estado ? h.envios[0] : null;
      }, `correo ${estado}`);
    } catch (error) {
      throw new Error(`No se observó ${estado}; último estado ${String(ultimoEstado)}.`, { cause: error });
    }
  };
  const familia = await crearFamilia(100, ['LABORATORIO', 'CLIENTE', 'INTERNO_USC']);
  assert.equal((await guardar(familia.hijas[0].id, true, 'Modelo B', 'lector')).statusCode, 403);
  const guardado = await guardar(familia.hijas[0].id, true, 'Modelo B');
  assert.equal(guardado.statusCode, 200, guardado.body);
  const fallido = await esperarEstado(familia.hijas[0].id, 'FALLIDO');
  assert.equal((await historial(familia.maestra)).envios.length, 1);
  assert.equal(await db.correo_envios.count({ where: { MODULO: 'ordenes_trabajo', ID_REGISTRO: { in: familia.hijas.map((h) => h.id) } } }), 0);
  const rec = await db.recepcion_equipo_detalles.findFirstOrThrow({ where: { ID_UNIDAD_FK: familia.hijas[0].unidad } });
  assert.equal(rec.MODELO, 'Modelo B');
  const detalleMaestro = await db.orden_trabajo_detalles.findFirstOrThrow({ where: { ID_ORDEN_TRABAJO_FK: familia.maestra, ID_UNIDAD_FK: familia.hijas[0].unidad } });
  assert.equal(detalleMaestro.MODELO, 'Modelo B');
  await db.clientes.update({ where: { ID_CLIENTE: cliente.ID_CLIENTE }, data: { CORREO: 'correcto@qa.invalid' } });
  assert.equal((await accion(familia.maestra, fallido.id, 'reintentar', false, 'lector')).statusCode, 403);
  const reintentos = await Promise.all([accion(familia.maestra, fallido.id, 'reintentar'), accion(familia.maestra, fallido.id, 'reintentar')]);
  assert.deepEqual(reintentos.map((r) => r.statusCode).sort(), [200, 409]);
  const enviado = await esperarEstado(familia.maestra, 'ENVIADO');
  assert.equal(enviado.destinatario, 'correcto@qa.invalid');
  assert.equal((await accion(familia.maestra, enviado.id, 'reenviar')).statusCode, 409);
  assert.equal((await accion(familia.maestra, enviado.id, 'reenviar', true)).statusCode, 200);
  await esperarHasta(async () => (await historial(familia.maestra)).envios.filter((e: { estado: string }) => e.estado === 'ENVIADO').length === 2 || null, 'reenvío');
  const hom = await crearFamilia(200, ['LABORATORIO']);
  await db.clientes.update({ where: { ID_CLIENTE: cliente.ID_CLIENTE }, data: { CORREO: 'incierto@qa.invalid' } });
  const cambio = await guardar(hom.maestra, true, 'Modelo C');
  assert.equal(cambio.statusCode, 200, cambio.body);
  const incierto = await esperarEstado(hom.maestra, 'RESULTADO_INCIERTO');
  assert.equal((await accion(hom.maestra, incierto.id, 'reintentar')).statusCode, 409);
  await db.clientes.update({ where: { ID_CLIENTE: cliente.ID_CLIENTE }, data: { CORREO: 'correcto@qa.invalid' } });
  const recuperado = await accion(hom.maestra, incierto.id, 'reintentar', true);
  assert.equal(recuperado.statusCode, 200, recuperado.body);
  assert.equal((await esperarEstado(hom.maestra, 'ENVIADO')).destinatario, 'correcto@qa.invalid');
  const sinAviso = await guardar(hom.maestra, false, 'Modelo D');
  assert.equal(sinAviso.statusCode, 200, sinAviso.body);
  assert.equal((await historial(hom.maestra)).envios.length, 1);

  // Un archivo de plantilla ausente debe dejar un fallo recuperable, sin enviar un adjunto incompleto.
  const docPlantilla = await db.documentos.findFirstOrThrow({
    where: { version_plantillas: { some: { plantillas: { MODULO: 'ORDEN_TRABAJO' } } } },
  });
  await db.documentos.update({ where: { ID_DOCUMENTO: docPlantilla.ID_DOCUMENTO }, data: { RUTA_URL: 'qa/ausente.xlsx' } });
  const conFallo = await guardar(hom.maestra, true, 'Modelo E');
  assert.equal(conFallo.statusCode, 200, conFallo.body);
  const generacionFallida = await esperarHasta(async () => {
    const h = await historial(hom.maestra);
    return h.generaciones.find((g: { estado: string }) => g.estado === 'FAILED') ?? null;
  }, 'fallo documental');
  await db.documentos.update({ where: { ID_DOCUMENTO: docPlantilla.ID_DOCUMENTO }, data: { RUTA_URL: docPlantilla.RUTA_URL } });
  const reintentoGeneracion = await app.inject({ method: 'POST',
    url: `/api/v1/ordenes/${hom.maestra}/historial-correo/generacion/${generacionFallida.id}/reintentar`,
    headers: { 'x-qa-role': 'editor' }, payload: { confirmar: false } });
  assert.equal(reintentoGeneracion.statusCode, 200, reintentoGeneracion.body);
  await esperarHasta(async () => {
    const h = await historial(hom.maestra);
    return h.envios.length === 2 && h.envios[0].estado === 'ENVIADO' ? h.envios[0] : null;
  }, 'envío tras recuperar la generación');
  const mensajes = await fetch('http://qa-mail:8025/api/v1/messages').then((r) => r.json()) as { messages: Array<{ ID: string; Subject: string }> };
  assert.equal(mensajes.messages.length, 5);
  const mensaje = await fetch(`http://qa-mail:8025/api/v1/message/${mensajes.messages[0].ID}`).then((r) => r.json()) as { Attachments: unknown[] };
  assert.equal(mensaje.Attachments.length, 1);
  assert.ok(await db.audit_logs.count({ where: { action: 'REINTENTO_CORREO_OT' } }));
  assert.ok(await db.audit_logs.count({ where: { action: 'REENVIO_CONFIRMADO_CORREO_OT' } }));
  assert.ok(await db.audit_logs.count({ where: { action: 'REINTENTO_GENERACION_OT' } }));

  const tecnicoRol = await db.roles.create({ data: {
    NOMBRE_ROL: 'Técnico', JUSTIFICACION: 'QA', DIRECTRIZ_DIRECTOR: false, PERMISOS_JSON: {},
  } });
  const tecnico = await db.usuarios.create({ data: { ID_USUARIO_AUTO_INCREMENT: 2, NOMBRE_COMPLETO: 'Técnico QA', contrase_a: 'no-login',
    CORREO_INSTITUCION: 'tecnico@qa.invalid', ID_ROL_FK: tecnicoRol.ID_ROL_INCREMENT, ESTADO: true } });
  const asignacion = await crearFamilia(300, ['LABORATORIO']);
  const unidad = asignacion.hijas[0];
  await db.ordenes_trabajo.update({ where: { ID_ORDEN_TRABAJO: unidad.id }, data: { estado: 'En_recepción' } });
  await db.recepcion_equipo_detalles.updateMany({ where: { ID_UNIDAD_FK: unidad.unidad }, data: {
    ESTAMPILLA: 'QA-ASIGNACION-300', ESTADO_IBC: { entrada: { E: true, T: true, D: true, A: true }, salida: {} },
  } });
  const invalida = await guardar(unidad.id, false, 'Modelo A', 'editor', usuario.ID_USUARIO_AUTO_INCREMENT);
  assert.equal(invalida.statusCode, 409, invalida.body);
  const asignada = await guardar(unidad.id, false, 'Modelo A', 'editor', tecnico.ID_USUARIO_AUTO_INCREMENT);
  assert.equal(asignada.statusCode, 200, asignada.body);
  assert.equal(await db.notificaciones.count({ where: { ID_USUARIO_FK: tecnico.ID_USUARIO_AUTO_INCREMENT } }), 1);
  const sinCambio = await guardar(unidad.id, false, 'Modelo A', 'editor', tecnico.ID_USUARIO_AUTO_INCREMENT);
  assert.equal(sinCambio.statusCode, 200, sinCambio.body);
  assert.equal(await db.notificaciones.count({ where: { ID_USUARIO_FK: tecnico.ID_USUARIO_AUTO_INCREMENT } }), 1);
  const auditoria = await db.audit_logs.findFirstOrThrow({ where: {
    action: 'ASSIGNMENT_UPDATE', tableName: 'ordenes_trabajo', recordId: String(unidad.id),
  } });
  const detalles = auditoria.details as { asignaciones: Array<{ instrumento: string; asignadoAnterior: string; asignadoNuevo: string }> };
  assert.equal(detalles.asignaciones[0].instrumento, 'Equipo 0');
  assert.equal(detalles.asignaciones[0].asignadoAnterior, 'Sin asignar');
  assert.equal(detalles.asignaciones[0].asignadoNuevo, 'Técnico QA');

  await db.usuarios.create({ data: { ID_USUARIO_AUTO_INCREMENT: 3, NOMBRE_COMPLETO: 'Editor QA 2', contrase_a: 'no-login',
    CORREO_INSTITUCION: 'editor2@qa.invalid', ID_ROL_FK: rol.ID_ROL_INCREMENT, ESTADO: true } });
  const concurrente = await crearFamilia(400, ['LABORATORIO']);
  const original = await db.ordenes_trabajo.findUniqueOrThrow({ where: { ID_ORDEN_TRABAJO: concurrente.maestra } });
  const ediciones = await Promise.all([
    guardar(concurrente.maestra, false, 'Edición A', 'editor', undefined, original.CODIGO_OT, '1'),
    guardar(concurrente.maestra, false, 'Edición B', 'editor', undefined, original.CODIGO_OT, '3'),
  ]);
  assert.deepEqual(ediciones.map((r) => r.statusCode).sort(), [200, 409], ediciones.map((r) => r.body).join('\n'));
  const final = await db.ordenes_trabajo.findUniqueOrThrow({ where: { ID_ORDEN_TRABAJO: concurrente.maestra } });
  assert.equal(final.VERSION, (original.VERSION ?? 1) + 1);
  assert.notEqual(final.CODIGO_OT, original.CODIGO_OT);
});
