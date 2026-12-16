import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';

// Requiere una base desechable con el seed y sus disparadores reales.
test('notificaciones: aislamiento HTTP y Socket.IO entre dos cuentas', {
  skip: process.env.NOTIFICACIONES_QA_ISOLATED !== '1',
  timeout: 60_000,
}, async () => {
  const dbUrl = new URL(process.env.DATABASE_URL_LOCAL ?? '');
  assert.equal(dbUrl.hostname, 'qa-db');
  assert.equal(dbUrl.pathname, '/notificacionesqa');
  const [{ PrismaClient }, { default: Fastify }, { default: auth }, { socketPlugin },
    { postgresListenerPlugin }, { default: notificaciones }, { default: errores }] = await Promise.all([
    import('@prisma/client'), import('fastify'), import('../src/plugins/auth.js'),
    import('../src/plugins/socket.js'), import('../src/plugins/postgrest-listener.js'),
    import('../src/routes/notificaciones.routes.js'), import('../src/plugins/error-handler.js'),
  ]);
  const db = new PrismaClient();
  const app = Fastify();
  app.decorate('prisma', db);
  const sockets: WebSocket[] = [];
  const esperarHasta = async (condicion: () => boolean, detalle: string) => {
    const limite = Date.now() + 5000;
    while (!condicion() && Date.now() < limite) await esperar(25);
    assert.ok(condicion(), detalle);
  };
  try {
    const rol = await db.roles.findFirstOrThrow();
    const crearUsuario = (sufijo: string) => db.usuarios.create({ data: {
      NOMBRE_COMPLETO: `QA ${sufijo}`, contrase_a: 'solo-prueba',
      ID_ROL_FK: rol.ID_ROL_INCREMENT, CORREO_INSTITUCION: `${sufijo}@example.invalid`, ESTADO: true,
    } });
    const a = await crearUsuario('cuenta-a');
    const b = await crearUsuario('cuenta-b');
    await app.register(auth);
    await app.register(socketPlugin);
    await app.register(postgresListenerPlugin);
    await app.register(errores);
    await app.register(notificaciones);
    const direccion = await app.listen({ host: '127.0.0.1', port: 0 });
    const token = (u: typeof a, version = u.UPDATE_AT?.getTime() ?? 0) => app.jwt.sign({
      sub: String(u.ID_USUARIO_AUTO_INCREMENT), sessionVersion: version,
    });
    const tokenA = token(a);
    const tokenB = token(b);
    const abrir = (credencial?: string) => {
      const ws = new WebSocket(direccion.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket');
      sockets.push(ws);
      const estado = { ws, aceptado: false, rechazado: false, eventos: [] as unknown[] };
      ws.addEventListener('message', ({ data }) => {
        const mensaje = String(data);
        if (mensaje.startsWith('0')) ws.send('40' + JSON.stringify(credencial ? { token: credencial } : {}));
        else if (mensaje === '2') ws.send('3');
        else if (mensaje.startsWith('40')) estado.aceptado = true;
        else if (mensaje.startsWith('44')) estado.rechazado = true;
        else if (mensaje.startsWith('42')) estado.eventos.push(JSON.parse(mensaje.slice(2)));
      });
      return estado;
    };
    const socketA = abrir(tokenA);
    const socketB = abrir(tokenB);
    const sinToken = abrir();
    const invalido = abrir(token(a, 123456789));
    await esperarHasta(() => socketA.aceptado && socketB.aceptado && sinToken.rechazado && invalido.rechazado,
      'Los usuarios válidos deben entrar y las sesiones inválidas deben ser rechazadas');
    socketA.ws.send('42' + JSON.stringify(['join_room', { userId: b.ID_USUARIO_AUTO_INCREMENT }]));
    await esperar(100);
    const idA = a.ID_USUARIO_AUTO_INCREMENT;
    const idB = b.ID_USUARIO_AUTO_INCREMENT;
    const notB = await db.notificaciones.create({ data: {
      ID_USUARIO_FK: idB, MENSAJE: 'QA privado B', MODULO: 'OT', NIVEL_PRIORIDAD: 'ALTA',
    } });
    const esCambio = (evento: unknown) => Array.isArray(evento) && evento[0] === 'cambio_realtime'
      && evento[1]?.tabla === 'notificaciones';
    await esperarHasta(() => socketB.eventos.some(esCambio), 'B debe recibir su notificación');
    await esperar(150);
    assert.equal(socketA.eventos.filter(esCambio).length, 0, 'A no debe recibir cambios de B');
    const notA = await db.notificaciones.create({ data: {
      ID_USUARIO_FK: idA, MENSAJE: 'QA privado A', MODULO: 'OT', NIVEL_PRIORIDAD: 'MEDIA',
    } });
    await esperarHasta(() => socketA.eventos.some(esCambio), 'A debe recibir su propia notificación');
    const cambio = socketA.eventos.find(esCambio) as unknown[];
    assert.deepEqual(cambio[1], { tabla: 'notificaciones', operacion: 'INSERT' });

    const solicitud = (metodo: string, ruta: string, credencial?: string, cuerpo?: unknown) => app.inject({
      method: metodo as 'GET' | 'POST' | 'PATCH' | 'DELETE', url: '/api/v1/notificaciones' + ruta,
      headers: credencial ? { authorization: 'Bearer ' + credencial } : {},
      ...(cuerpo ? { payload: cuerpo } : {}),
    });
    assert.equal((await solicitud('GET', '/' + idA)).statusCode, 401);
    assert.equal((await solicitud('GET', '/' + idA, token(a, 123456789))).statusCode, 401);
    assert.equal((await solicitud('GET', '/' + idB, tokenA)).statusCode, 403);
    assert.equal((await solicitud('GET', '/' + idB + '/historial', tokenA)).statusCode, 403);
    assert.equal((await solicitud('DELETE', '/usuario/' + idB, tokenA)).statusCode, 403);
    assert.equal((await solicitud('PATCH', '/usuario/' + idB + '/leidas', tokenA)).statusCode, 403);
    assert.equal((await solicitud('POST', '', tokenA, {
      idUsuario: idB, mensaje: 'QA', modulo: 'OT', nivelPrioridad: 'ALTA',
    })).statusCode, 403);
    assert.equal((await solicitud('PATCH', '/' + notB.ID_NOTIFICACION + '/leida', tokenA)).statusCode, 404);
    assert.equal((await solicitud('DELETE', '/' + notB.ID_NOTIFICACION, tokenA)).statusCode, 404);
    const propia = await solicitud('GET', '/' + idA, tokenA);
    assert.equal(propia.statusCode, 200);
    assert.ok(propia.json().data.every((n: { idUsuario: number }) => n.idUsuario === idA));
    assert.equal((await solicitud('PATCH', '/' + notA.ID_NOTIFICACION + '/leida', tokenA)).statusCode, 200);
    assert.equal((await solicitud('DELETE', '/' + notA.ID_NOTIFICACION, tokenA)).statusCode, 200);
    const intacta = await db.notificaciones.findUniqueOrThrow({ where: { ID_NOTIFICACION: notB.ID_NOTIFICACION } });
    assert.equal(intacta.VISTO, false);
  } finally {
    for (const ws of sockets) ws.close();
    await app.close();
    await db.$disconnect();
  }
});
