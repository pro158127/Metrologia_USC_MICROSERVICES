import assert from 'node:assert/strict';
import test from 'node:test';
import type { FastifyRequest } from 'fastify';

// Solo lectura sobre los documentos creados por el flujo aislado de OT.
test('los documentos y Excel históricos de OT respetan permisos en PostgreSQL', {
  skip: process.env.OT_QA_ISOLATED !== '1', timeout: 120_000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL_LOCAL ?? '');
  assert.equal(url.hostname, 'qa-db');
  assert.equal(url.pathname, '/otqa');
  const [{ PrismaClient }, { autorizarDocumento }, { default: Fastify }, { default: documentos }, { default: errores }] = await Promise.all([
    import('@prisma/client'), import('../src/services/documento-acceso.service.js'), import('fastify'),
    import('../src/routes/documentos.routes.js'), import('../src/plugins/error-handler.js'),
  ]);
  const db = new PrismaClient();
  const app = Fastify();
  app.decorate('prisma', db);
  app.decorate('authenticate', async (request) => {
    const key = (request.query as { key?: string }).key;
    const permiso = request.headers['x-qa-permiso'] === 'ot';
    request.user = { sub: '1', purpose: 'document-preview', fileKey: key, user: { permissions: { permisos: {
      ordenes_de_trabajo: { ver_listado: permiso }, clientes: { consultar: !permiso },
    } } } } as typeof request.user;
  });
  const solicitud = (ver: boolean) => ({ user: { sub: '1', user: { permissions: { permisos: {
    ordenes_de_trabajo: { ver_listado: ver }, clientes: { consultar: !ver },
  } } } } }) as unknown as FastifyRequest;
  try {
    await app.register(errores);
    await app.register(documentos);
    const doc = await db.documentos.findFirstOrThrow({
      where: { ID_ORDEN_TRABAJO_FK: { not: null }, version_documentos: { some: {} } },
      include: { version_documentos: true },
    });
    const denegado = (e: unknown) => (e as { statusCode?: number }).statusCode === 403;
    const claves = [doc.RUTA_URL, ...doc.version_documentos.flatMap((v) => {
      const datos = v.content_json as { excel?: string; pdf?: string } | null;
      return [v.RUTA_URL, datos?.excel, datos?.pdf].filter((key): key is string => Boolean(key));
    })];
    assert.ok(claves.some((key) => /\.xlsx$/i.test(key)), 'Se requiere una versión Excel generada');
    for (const key of new Set(claves)) {
      await autorizarDocumento(db, solicitud(true), key);
      await assert.rejects(() => autorizarDocumento(db, solicitud(false), key), denegado);
    }
    for (const key of [doc.RUTA_URL, claves.find((k) => /\.xlsx$/i.test(k))!]) {
      const url = `/api/v1/documentos/stream?key=${encodeURIComponent(key)}`;
      const permitido = await app.inject({ url, headers: { 'x-qa-permiso': 'ot' } });
      assert.equal(permitido.statusCode, 200, permitido.body.slice(0, 200));
      assert.ok(permitido.rawPayload.length > 0);
      const denegado = await app.inject({ url, headers: { 'x-qa-permiso': 'clientes' } });
      assert.equal(denegado.statusCode, 403, denegado.body);
    }
  } finally {
    await app.close();
    await db.$disconnect();
  }
});
