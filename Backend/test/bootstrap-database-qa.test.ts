import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import pg from 'pg';

test('el arranque conserva una base existente y rechaza diferencias de esquema', {
  skip: process.env.BOOTSTRAP_QA_ISOLATED !== '1',
  timeout: 180_000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL_LOCAL ?? '');
  assert.equal(url.hostname, 'qa-db');
  assert.equal(url.pathname, '/bootstrapqa');
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  const ejecutar = () => spawnSync(process.execPath, ['scripts/bootstrap-database.mjs'], {
    cwd: process.cwd(), env: process.env, encoding: 'utf8', timeout: 150_000,
  });
  let cambioRol = false;
  let cambioEsquema = false;
  let cambioDirector = false;
  let triggerDeshabilitado = false;
  let correoDirector = '';
  let justificacion: string | null = null;
  try {
    const { rows: [inicial] } = await db.query(
      "SELECT count(*)::int AS cantidad FROM pg_tables WHERE schemaname = 'public'",
    );
    assert.equal(inicial.cantidad, 0, 'La base QA debe estar vacía');
    const primera = ejecutar();
    assert.equal(primera.status, 0, primera.stderr);
    const { rows: [rol] } = await db.query('SELECT "JUSTIFICACION" FROM roles WHERE "ID_ROL_INCREMENT" = 1');
    assert.ok(rol);
    justificacion = rol.JUSTIFICACION;
    await db.query('UPDATE roles SET "JUSTIFICACION" = $1 WHERE "ID_ROL_INCREMENT" = 1', ['QA conservar']);
    cambioRol = true;
    const segunda = ejecutar();
    assert.equal(segunda.status, 0, segunda.stderr);
    const { rows: [conservado] } = await db.query('SELECT "JUSTIFICACION" FROM roles WHERE "ID_ROL_INCREMENT" = 1');
    assert.equal(conservado.JUSTIFICACION, 'QA conservar');
    await db.query('ALTER TABLE clientes ADD COLUMN qa_drift text');
    cambioEsquema = true;
    const divergente = ejecutar();
    assert.notEqual(divergente.status, 0);
    assert.match(divergente.stderr, /difiere del esquema/);
    const { rows: [columna] } = await db.query(
      "SELECT count(*)::int AS cantidad FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clientes' AND column_name = 'qa_drift'",
    );
    assert.equal(columna.cantidad, 1);
    await db.query('ALTER TABLE clientes DROP COLUMN qa_drift');
    cambioEsquema = false;
    const { rows: [director] } = await db.query(
      'SELECT "CORREO_INSTITUCION" FROM usuarios WHERE "CORREO_INSTITUCION" = $1',
      ['director@usc.edu.co'],
    );
    correoDirector = director.CORREO_INSTITUCION;
    await db.query('UPDATE usuarios SET "CORREO_INSTITUCION" = $1 WHERE "CORREO_INSTITUCION" = $2',
      ['director.qa@example.invalid', correoDirector]);
    cambioDirector = true;
    assert.equal(ejecutar().status, 0, 'Un director activo puede cambiar su correo');
    await db.query('UPDATE usuarios SET "ESTADO" = false WHERE "CORREO_INSTITUCION" = $1',
      ['director.qa@example.invalid']);
    const sinDirector = ejecutar();
    assert.notEqual(sinDirector.status, 0);
    assert.match(sinDirector.stderr, /inicialización incompleta/);
    await db.query('UPDATE usuarios SET "ESTADO" = true WHERE "CORREO_INSTITUCION" = $1', ['director.qa@example.invalid']);
    await db.query('ALTER TABLE notificaciones DISABLE TRIGGER trg_notify_cambios');
    triggerDeshabilitado = true;
    const sinNotificaciones = ejecutar();
    assert.notEqual(sinNotificaciones.status, 0);
    assert.match(sinNotificaciones.stderr, /Faltan disparadores/);
  } finally {
    if (triggerDeshabilitado) await db.query('ALTER TABLE notificaciones ENABLE TRIGGER trg_notify_cambios');
    if (cambioDirector) await db.query(
      'UPDATE usuarios SET "CORREO_INSTITUCION" = $1, "ESTADO" = true WHERE "CORREO_INSTITUCION" = $2',
      [correoDirector, 'director.qa@example.invalid'],
    );
    if (cambioEsquema) await db.query('ALTER TABLE clientes DROP COLUMN qa_drift');
    if (cambioRol) await db.query('UPDATE roles SET "JUSTIFICACION" = $1 WHERE "ID_ROL_INCREMENT" = 1', [justificacion]);
    await db.end();
  }
});
