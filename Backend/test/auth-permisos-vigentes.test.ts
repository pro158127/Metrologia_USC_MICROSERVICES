import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import auth from '../src/plugins/auth.js';
import errores from '../src/plugins/error-handler.js';
import { assertPermission } from '../src/lib/permissions.js';

test('un JWT anterior no conserva permisos retirados del rol', async () => {
  const secretoAnterior = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = 'secreto-exclusivo-de-prueba-local';
  const app = Fastify();
  let consultar = false;
  app.decorate('prisma', { usuarios: { findUnique: async () => ({
    ESTADO: true, elminado: false, UPDATE_AT: null,
    roles: { NOMBRE_ROL: 'Secretaria', PERMISOS_JSON: JSON.stringify({ permisos: { clientes: { consultar } } }) },
  }) } });
  try {
    await app.register(errores);
    await app.register(auth);
    app.get('/documento', { preHandler: [app.authenticate] }, async (request) => {
      assertPermission(request, 'clientes', 'consultar');
      return { ok: true };
    });
    await app.ready();
    const token = app.jwt.sign({ sub: '1', email: 'qa@example.invalid', sessionVersion: 0,
      user: { id: '1', email: 'qa@example.invalid', permissions: { permisos: { clientes: { consultar: true } } } } });
    const headers = { authorization: `Bearer ${token}` };
    assert.equal((await app.inject({ url: '/documento', headers })).statusCode, 403);
    consultar = true;
    assert.equal((await app.inject({ url: '/documento', headers })).statusCode, 200);
    consultar = false;
    assert.equal((await app.inject({ url: '/documento', headers })).statusCode, 403);
  } finally {
    await app.close();
    if (secretoAnterior === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = secretoAnterior;
  }
});
