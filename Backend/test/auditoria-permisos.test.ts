import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import rutas from '../src/routes/audit.routes.js';
import errores from '../src/plugins/error-handler.js';

test('la consulta y exportación de bitácora exigen el permiso de administración', async () => {
  const app = Fastify();
  let consultas = 0;
  app.decorate('prisma', {
    audit_logs: { count: async () => { consultas++; return 0; }, findMany: async () => { consultas++; return []; } },
    $transaction: async (ops: unknown[]) => Promise.all(ops),
  });
  app.decorate('authenticate', async (request) => {
    request.user = { sub: '1', user: { permissions: { permisos: {
      administracion: { consultar_bitacora_auditoria: request.headers['x-qa-permiso'] === 'si' },
    } } } } as typeof request.user;
  });
  try {
    await app.register(errores);
    await app.register(rutas);
    const denegado = await app.inject('/api/v1/audit');
    assert.equal(denegado.statusCode, 403, denegado.body);
    const exportacion = await app.inject({ method: 'POST', url: '/api/audit/export', payload: {} });
    assert.equal(exportacion.statusCode, 403, exportacion.body);
    assert.equal(consultas, 0);
    const permitido = await app.inject({ url: '/api/v1/audit', headers: { 'x-qa-permiso': 'si' } });
    assert.equal(permitido.statusCode, 200, permitido.body);
    assert.equal(consultas, 2);
  } finally {
    await app.close();
  }
});
