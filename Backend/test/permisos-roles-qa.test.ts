import assert from 'node:assert/strict';
import test from 'node:test';

test('permisos reales por rol, sesión revocada y bitácora', {
  skip: process.env.ROLES_QA_ISOLATED !== '1', timeout: 120_000,
}, async (t) => {
  const url = new URL(process.env.DATABASE_URL_LOCAL!);
  assert.equal(url.hostname, 'qa-db');
  assert.equal(url.pathname, '/rolesqa');
  process.env.AUTH_SECRET ??= 'qa-only-secret-for-role-tests';
  const [{ PrismaClient }, { default: Fastify }, { default: auth }, { default: errores },
    { default: clientes }, { default: cotizaciones }, { default: ordenes }, { default: recepciones },
    { default: certificados }, { default: reportes }, { default: audit }, { default: usuarios },
    { default: plantillas }, { default: tarifas }, { default: facturas }] = await Promise.all([
    import('@prisma/client'), import('fastify'), import('../src/plugins/auth.js'), import('../src/plugins/error-handler.js'),
    import('../src/routes/clientes.routes.js'), import('../src/routes/cotizaciones.routes.js'),
    import('../src/routes/ordenes.routes.js'), import('../src/routes/recepciones.routes.js'),
    import('../src/routes/certificados.routes.js'), import('../src/routes/reportes.routes.js'),
    import('../src/routes/audit.routes.js'), import('../src/routes/usuarios.routes.js'),
    import('../src/routes/plantillas.routes.js'), import('../src/routes/tarifas.routes.js'),
    import('../src/routes/facturas.routes.js'),
  ]);
  const db = new PrismaClient();
  const app = Fastify();
  app.decorate('prisma', db);
  t.after(async () => { await app.close(); await db.$disconnect(); });
  await app.register(auth);
  await app.register(errores);
  for (const ruta of [clientes, cotizaciones, ordenes, recepciones, certificados, reportes, audit, usuarios, plantillas, tarifas, facturas]) {
    await app.register(ruta);
  }
  await app.ready();
  const roles = await db.roles.findMany({ orderBy: { ID_ROL_INCREMENT: 'asc' } });
  assert.equal(roles.length, 5);
  const cliente = await db.clientes.create({ data: { NIT: 'QA-ROLES', RAZON_SOCIAL: 'QA roles', CORREO: 'roles@qa.invalid' } });
  const cot = await db.cotizaciones.create({ data: { CODIGO_COTIZACION: 'COT-26-9900A', ID_CLIENTE_FK: cliente.ID_CLIENTE } });
  const casos: Array<{ ruta: string; permiso: Array<[string, string]>; modulo?: string }> = [
    { ruta: '/api/v1/clientes', permiso: [['clientes', 'consultar']] },
    { ruta: '/api/v1/cotizaciones', permiso: [], modulo: 'cotizaciones' },
    { ruta: '/api/v1/cotizaciones/' + cot.ID_COTIZACION, permiso: [], modulo: 'cotizaciones' },
    { ruta: '/api/v1/cotizaciones/' + cot.ID_COTIZACION + '/documentos', permiso: [], modulo: 'cotizaciones' },
    { ruta: '/api/v1/ordenes/listado', permiso: [['ordenes_de_trabajo', 'ver_listado']] },
    { ruta: '/api/v1/recepciones/listado', permiso: [], modulo: 'recepcion_de_equipos' },
    { ruta: '/api/v1/recepciones/enriquecidas', permiso: [], modulo: 'recepcion_de_equipos' },
    { ruta: '/api/v1/certificados', permiso: [['revision', 'revisar_aprobar_acreditados'], ['revision', 'revisar_aprobar_no_acreditados']] },
    { ruta: '/api/v1/reportes', permiso: [['reportes_y_consolidados', 'ver_tablero_indicadores'], ['reportes_y_consolidados', 'exportar_base_de_datos'], ['reportes_y_consolidados', 'generar_consolidado_ventas']] },
    { ruta: '/api/v1/audit', permiso: [['administracion', 'consultar_bitacora_auditoria']] },
    { ruta: '/api/v1/usuarios', permiso: [['administracion', 'gestionar_usuarios_roles']] },
    { ruta: '/api/v1/plantillas', permiso: [['administracion', 'configurar_plantillas_documentos']] },
    { ruta: '/api/v1/tarifas', permiso: [], modulo: 'cotizaciones' },
    { ruta: '/api/v1/facturas', permiso: [['facturas', 'consultar']] },
  ];
  for (const rol of roles) {
    const usuario = await db.usuarios.create({ data: { NOMBRE_COMPLETO: 'QA ' + rol.NOMBRE_ROL,
      CORREO_INSTITUCION: 'rol-' + rol.ID_ROL_INCREMENT + '@qa.invalid', contrase_a: 'no-login',
      ID_ROL_FK: rol.ID_ROL_INCREMENT, ESTADO: true } });
    const token = app.jwt.sign({ sub: String(usuario.ID_USUARIO_AUTO_INCREMENT),
      sessionVersion: usuario.UPDATE_AT?.getTime() ?? 0, user: { permissions: { permisos: {} } } });
    const permisos = (rol.PERMISOS_JSON as { permisos: Record<string, Record<string, boolean>> }).permisos;
    for (const caso of casos) {
      const permitido = caso.modulo ? Object.values(permisos[caso.modulo] ?? {}).some(Boolean)
        : caso.permiso.some(([modulo, accion]) => permisos[modulo]?.[accion] === true);
      const respuesta = await app.inject({ method: 'GET', url: caso.ruta, headers: { authorization: 'Bearer ' + token } });
      assert.equal(respuesta.statusCode, permitido ? 200 : 403, rol.NOMBRE_ROL + ' ' + caso.ruta + ' ' + respuesta.body.slice(0, 200));
    }
    if (rol.NOMBRE_ROL === 'Director Técnico') {
      const tokens = await Promise.all(Array.from({ length: 50 }, async (_, indice) => {
        const usuarioCarga = await db.usuarios.create({ data: { NOMBRE_COMPLETO: `Carga QA ${indice}`,
          CORREO_INSTITUCION: `carga-${indice}@qa.invalid`, contrase_a: 'no-login',
          ID_ROL_FK: rol.ID_ROL_INCREMENT, ESTADO: true } });
        return app.jwt.sign({ sub: String(usuarioCarga.ID_USUARIO_AUTO_INCREMENT),
          sessionVersion: usuarioCarga.UPDATE_AT?.getTime() ?? 0, user: { permissions: { permisos: {} } } });
      }));
      for (const concurrencia of [10, 50]) {
        const tiempos: number[] = [];
        for (const ruta of ['/api/v1/cotizaciones', '/api/v1/recepciones/listado', '/api/v1/ordenes/listado']) {
          const respuestas = await Promise.all(Array.from({ length: concurrencia }, async (_, indice) => {
            const inicio = performance.now();
            const respuesta = await app.inject({ method: 'GET', url: ruta, headers: { authorization: 'Bearer ' + tokens[indice] } });
            tiempos.push(performance.now() - inicio);
            return respuesta.statusCode;
          }));
          assert.ok(respuestas.every((codigo) => codigo === 200), `${ruta}: ${respuestas.join(',')}`);
        }
        tiempos.sort((a, b) => a - b);
        console.log(`[QA rendimiento] ${concurrencia} usuarios, ${tiempos.length} consultas, p50=${Math.round(tiempos[Math.floor(tiempos.length * .5)])} ms, p95=${Math.round(tiempos[Math.floor(tiempos.length * .95)])} ms`);
      }
    }
    const sinSesion = await app.inject({ method: 'GET', url: '/api/v1/clientes' });
    assert.equal(sinSesion.statusCode, 401);
    await db.usuarios.update({ where: { ID_USUARIO_AUTO_INCREMENT: usuario.ID_USUARIO_AUTO_INCREMENT },
      data: { ESTADO: false } });
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/clientes', headers: { authorization: 'Bearer ' + token } })).statusCode, 401);
  }
});
