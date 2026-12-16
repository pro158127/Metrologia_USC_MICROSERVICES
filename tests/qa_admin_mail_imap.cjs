// End-to-end QA: create a synthetic user through the Administration API,
// wait for the controlled Gmail send, then remove QA rows and the BullMQ job.
// Read a unique marker from stdin, derive a plus-alias of the configured Gmail
// sender, then return the alias only to the local runner (which keeps it private).
const crypto = require('node:crypto');
const fs = require('node:fs');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const { Queue } = require('../Backend/node_modules/bullmq');
const Redis = require('../Backend/node_modules/ioredis');
const prisma = new PrismaClient();

function makeJwt(payload, secret) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function readInput() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

function parseEnvKey(file, key) {
  const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find((row) => row.trim().startsWith(`${key}=`));
  if (!line) return '';
  return line.slice(line.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
}

async function main() {
  const { marker } = await readInput();
  const sender = parseEnvKey('/workspace/Frontend/.env', 'SMTP_USER').toLowerCase();
  const [local, domain] = sender.split('@');
  if (!/^QA-ADM-[A-Z0-9-]+$/.test(marker) || !local || domain !== 'gmail.com') {
    throw new Error('El destinatario o marcador no es alias de aceptación QA.');
  }
  const recipient = `${local}+${String(marker).toLowerCase()}@${domain}`;
  const [director, role] = await Promise.all([
    prisma.usuarios.findFirst({ where: { ESTADO: true, elminado: false }, include: { roles: true } }),
    prisma.roles.findFirst({ where: { NOMBRE_ROL: 'Secretaria' } }),
  ]);
  if (!director || director.roles?.NOMBRE_ROL !== 'Director Técnico' || !role) throw new Error('Falta Director o rol Secretaria en QA.');

  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const token = makeJwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
    user: { id: String(director.ID_USUARIO_AUTO_INCREMENT), permissions: { permisos: permissions?.permisos ?? {} } },
  }, process.env.AUTH_SECRET);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const startedAt = new Date(Date.now() - 1000);
  let userId;
  let emailRecord;
  let queue;
  try {
    const createResponse = await fetch('http://127.0.0.1:3001/api/v1/usuarios', {
      method: 'POST', headers,
      body: JSON.stringify({ nombre: 'Usuario correo QA temporal', correo: recipient, idRol: role.ID_ROL_INCREMENT, estado: false }),
    });
    if (!createResponse.ok) throw new Error(`La API de Administración respondió ${createResponse.status}.`);
    const user = await prisma.usuarios.findUnique({ where: { CORREO_INSTITUCION: recipient }, select: { ID_USUARIO_AUTO_INCREMENT: true } });
    if (!user) throw new Error('La API respondió sin crear el usuario sintético.');
    userId = user.ID_USUARIO_AUTO_INCREMENT;

    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      emailRecord = await prisma.correo_envios.findFirst({
        where: { ID_REGISTRO: userId, TEMPLATE_TYPE: 'crear_usuario', DESTINATARIO: recipient, CREATED_AT: { gte: startedAt } },
        orderBy: { ID_ENVIO_CORREO: 'desc' },
        select: { ID_ENVIO_CORREO: true, ESTADO: true, INTENTOS: true, ID_JOB: true },
      });
      if (emailRecord?.ESTADO === 'ENVIADO' || emailRecord?.ESTADO === 'FALLIDO') break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!emailRecord) throw new Error('No se registró el despacho de bienvenida.');
    console.log(JSON.stringify({ case: 'QA-ADM-MAIL-IMAP-01', apiStatus: 200, mailState: emailRecord.ESTADO, attempts: emailRecord.INTENTOS, recipient }));
    if (emailRecord.ESTADO !== 'ENVIADO') process.exitCode = 1;
  } finally {
    if (emailRecord?.ID_JOB) {
      const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
      queue = new Queue('email_queue_jobs', { connection });
      const job = await queue.getJob(emailRecord.ID_JOB);
      if (job) await job.remove().catch(() => undefined);
      await queue.close();
      await connection.quit();
    }
    if (emailRecord) await prisma.correo_envios.deleteMany({ where: { ID_ENVIO_CORREO: emailRecord.ID_ENVIO_CORREO } });
    if (userId) {
      await prisma.audit_logs.deleteMany({ where: { tableName: 'usuarios', recordId: String(userId) } });
      await prisma.usuarios.deleteMany({ where: { ID_USUARIO_AUTO_INCREMENT: userId } });
    }
  }
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-ADM-MAIL-IMAP-01 failed: ${error.message}`);
  process.exitCode = 1;
});
