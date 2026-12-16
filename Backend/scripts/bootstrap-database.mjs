import { spawnSync } from 'node:child_process';
import pg from 'pg';

if (!process.env.DATABASE_URL_LOCAL) {
  throw new Error('Falta DATABASE_URL_LOCAL para preparar la base.');
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL_LOCAL });
const prisma = './node_modules/.bin/prisma';

function ejecutar(comando, argumentos, codigos = [0]) {
  const resultado = spawnSync(comando, argumentos, { stdio: 'inherit', env: process.env });
  if (resultado.error || !codigos.includes(resultado.status)) {
    throw new Error('No se pudo completar la preparación de la base. Revise el registro antes de continuar.');
  }
  return resultado.status;
}

try {
  await db.connect();
  // Evita dos inicializaciones simultáneas de la misma base.
  await db.query('SELECT pg_advisory_lock(92173, 1)');
  const { rows: [estado] } = await db.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_tables
      WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'
    ) AS existente
  `);
  if (!estado.existente) {
    console.log('Base vacía. Se creará el esquema inicial y se ejecutará la semilla.');
    ejecutar(prisma, ['db', 'push', '--skip-generate']);
    ejecutar('./node_modules/.bin/tsx', ['prisma/seed.ts']);
  } else {
    const diferencia = ejecutar(prisma, [
      'migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma',
      '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code',
    ], [0, 2]);
    if (diferencia === 2) {
      throw new Error('La base existente difiere del esquema. Respalde y revise una migración antes de desplegar.');
    }
    const { rows: [semilla] } = await db.query(`
      SELECT EXISTS (
        SELECT 1 FROM public.usuarios u
        JOIN public.roles r ON r."ID_ROL_INCREMENT" = u."ID_ROL_FK"
        WHERE r."NOMBRE_ROL" = 'Director Técnico' AND u."ESTADO" = true AND u.elminado = false
      ) AS lista
    `);
    if (!semilla.lista) {
      throw new Error('La base existente tiene una inicialización incompleta. Revise la semilla antes de continuar.');
    }
    const { rows: [notificaciones] } = await db.query(`
      SELECT to_regclass('public.realtime_event_seq') IS NOT NULL AND
        to_regprocedure('public.notify_cambio_tablas()') IS NOT NULL AND
        NOT EXISTS (
          SELECT 1 FROM unnest(ARRAY[
            'usuarios', 'clientes', 'cotizaciones', 'cotizacion_detalles',
            'ordenes_trabajo', 'orden_trabajo_detalles', 'recepciones_equipo',
            'recepcion_equipo_detalles', 'calibraciones', 'certificados',
            'certificado_sellos', 'tarifas', 'historial_tarifas', 'notificaciones',
            'facturas', 'seguimientos_comerciales', 'sellos', 'plantillas_sellos',
            'roles', 'documentos', 'version_documentos', 'parametros_sistema',
            'version_plantillas', 'plantillas', 'historial_estado_cotizacion'
          ]) AS requerido(tabla)
          WHERE NOT EXISTS (
            SELECT 1 FROM pg_trigger t
            JOIN pg_class c ON c.oid = t.tgrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = requerido.tabla
              AND t.tgname = 'trg_notify_cambios' AND t.tgenabled IN ('O', 'A')
              AND t.tgfoid = to_regprocedure('public.notify_cambio_tablas()')
          )
        ) AS listas
    `);
    if (!notificaciones.listas) {
      throw new Error('Faltan disparadores de notificación. Revise una migración SQL antes de continuar.');
    }
    console.log('Esquema existente verificado. Se conservan datos, roles y credenciales.');
  }
} finally {
  await db.end();
}
