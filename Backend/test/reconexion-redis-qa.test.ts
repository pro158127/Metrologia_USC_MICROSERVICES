import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { setTimeout as esperar } from 'node:timers/promises';

test('la cola se recupera después de reiniciar Redis en QA', {
  skip: process.env.RECONEXION_QA_ISOLATED !== '1', timeout: 60_000,
}, async (t) => {
  assert.equal(new URL(process.env.REDIS_URL!).hostname, 'qa-redis');
  assert.equal(new URL(process.env.DATABASE_URL_LOCAL!).hostname, 'qa-db');
  const { getRedisConnection, getCronQueue } = await import('../src/lib/queue/queue.js');
  const redis = getRedisConnection();
  const cola = getCronQueue();
  t.after(async () => { await cola.close(); await redis.quit(); });
  assert.equal(await redis.ping(), 'PONG');
  console.log('[QA RECONEXION] LISTO');
  const esperarMarca = async (nombre: string) => {
    const limite = Date.now() + 25_000;
    while (Date.now() < limite) {
      try { await access(`/qa-control/${nombre}`); return; } catch { await esperar(100); }
    }
    throw new Error(`No llegó la señal ${nombre}`);
  };
  await esperarMarca('detenido');
  await esperarMarca('iniciado');
  const limite = Date.now() + 20_000;
  let recuperado = false;
  while (Date.now() < limite) {
    try { recuperado = (await Promise.race([redis.ping(), esperar(1000).then(() => '')])) === 'PONG'; }
    catch { recuperado = false; }
    if (recuperado) break;
    await esperar(200);
  }
  assert.ok(recuperado, 'Redis no recuperó la conexión');
  const trabajo = await cola.add('reconexion-qa', { tarea: 'prueba_qa' });
  assert.ok(trabajo.id);
  await trabajo.remove();
});
