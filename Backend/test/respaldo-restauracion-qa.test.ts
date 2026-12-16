import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

test('respaldo programado y restauración de PostgreSQL y archivos', {
  skip: process.env.BACKUP_QA_ISOLATED !== '1', timeout: 180_000,
}, async (t) => {
  const url = new URL(process.env.DATABASE_URL_LOCAL!);
  assert.equal(url.hostname, 'qa-db');
  assert.equal(url.pathname, '/funcqa');
  assert.equal(new URL(process.env.REDIS_URL!).hostname, 'qa-redis');
  assert.equal(new URL(process.env.OBJECT_STORAGE_ENDPOINT!).hostname, 'qa-s3');
  assert.equal(process.env.OBJECT_STORAGE_BUCKET_NAME, 'qa-docs');
  assert.equal(process.env.OBJECT_STORAGE_BUCKET_BACKUP_DB, 'qa-backup-db');
  assert.equal(process.env.OBJECT_STORAGE_BUCKET_BACKUP_FILES, 'qa-backup-files');
  const [{ S3Client, ListObjectsV2Command, GetObjectCommand }, { default: pg }, { QueueEvents },
    { getCronQueue, getRedisConnection }] = await Promise.all([
    import('@aws-sdk/client-s3'), import('pg'), import('bullmq'), import('../src/lib/queue/queue.js'),
  ]);
  const s3 = new S3Client({ endpoint: process.env.OBJECT_STORAGE_ENDPOINT, region: 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY!, secretAccessKey: process.env.OBJECT_STORAGE_SECRET_KEY! } });
  const adminUrl = new URL(url); adminUrl.pathname = '/postgres'; adminUrl.search = '';
  const restoreUrl = new URL(url); restoreUrl.pathname = '/restoreqa'; restoreUrl.search = '';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const versionServidor = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num);
  const majorServidor = Math.floor(versionServidor / 10_000);
  for (const herramienta of ['pg_dump', 'psql']) {
    const version = spawnSync(herramienta, ['--version'], { encoding: 'utf8' });
    assert.equal(version.status, 0, `No se pudo ejecutar ${herramienta}`);
    assert.equal(Number(version.stdout.match(/PostgreSQL\)\s+(\d+)/)?.[1]), majorServidor,
      `${herramienta} debe coincidir con la versión principal del servidor`);
  }
  // Solo se opera sobre la instancia aislada qa-db y la base de restauración de prueba.
  await admin.query('DROP DATABASE IF EXISTS restoreqa WITH (FORCE)');
  await admin.query('CREATE DATABASE restoreqa');
  let log = '';
  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/workers/cron.worker.ts'],
    { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (b) => { log = (log + b).slice(-6000); });
  const queue = getCronQueue();
  const events = new QueueEvents(queue.name, { connection: getRedisConnection() });
  t.after(async () => {
    if (worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise<void>((resolve) => worker.once('exit', () => resolve()));
    }
    await events.close(); await queue.close(); await getRedisConnection().quit();
    s3.destroy(); await admin.end();
  });
  await events.waitUntilReady();
  const job = await queue.add('backup-qa', { tarea: 'backup' });
  try { await job.waitUntilFinished(events, 140_000); } catch (e) { throw new Error('Respaldo falló: ' + log, { cause: e }); }
  const listar = async (Bucket: string) => {
    const llaves: string[] = [];
    let ContinuationToken: string | undefined;
    do {
      const pagina = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
      for (const obj of pagina.Contents ?? []) if (obj.Key) llaves.push(obj.Key);
      ContinuationToken = pagina.IsTruncated ? pagina.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return llaves.sort();
  };
  const leer = async (Bucket: string, Key: string) => {
    const r = await s3.send(new GetObjectCommand({ Bucket, Key }));
    assert.ok(r.Body);
    return Buffer.from(await r.Body.transformToByteArray());
  };
  const dumps = await listar('qa-backup-db');
  const dump = dumps.sort().reverse().find((k) => k.startsWith('backups/backup_') && k.endsWith('.sql.gz'));
  assert.ok(dump);
  const sql = gunzipSync(await leer('qa-backup-db', dump));
  const restore = spawnSync('psql', ['--set', 'ON_ERROR_STOP=1', '--dbname', restoreUrl.toString()],
    { input: sql, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(restore.status, 0, restore.stderr?.toString().slice(-1000));
  const origen = new pg.Client({ connectionString: url.toString() });
  const destino = new pg.Client({ connectionString: restoreUrl.toString() });
  await Promise.all([origen.connect(), destino.connect()]);
  try {
    for (const tabla of ['clientes', 'cotizaciones', 'ordenes_trabajo', 'certificados', 'facturas']) {
      const consulta = 'SELECT count(*)::int AS total FROM "' + tabla + '"';
      assert.equal((await destino.query(consulta)).rows[0].total, (await origen.query(consulta)).rows[0].total, tabla);
    }
  } finally { await Promise.all([origen.end(), destino.end()]); }
  const documentos = await listar('qa-docs');
  const respaldados = await listar('qa-backup-files');
  assert.ok(documentos.length > 0);
  assert.deepEqual(respaldados, documentos);
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  for (const key of documentos) assert.equal(hash(await leer('qa-docs', key)), hash(await leer('qa-backup-files', key)), key);
});
