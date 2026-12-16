// Probe notification ownership/auth checks in isolated QA. A temporary
// synthetic Secretary and notification are always removed in finally.
const crypto = require('node:crypto');
const argon2 = require('../Backend/node_modules/argon2');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const prisma = new PrismaClient();
const email = 'qa.notification.secretary.20261209@example.invalid';

function makeJwt(payload, secret) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = b64({ alg: 'HS256', typ: 'JWT' });
  const claims = b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });
  const body = `${header}.${claims}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function main() {
  const [director, secretaryRole] = await Promise.all([
    prisma.usuarios.findFirst({ where: { ESTADO: true, elminado: false }, include: { roles: true } }),
    prisma.roles.findFirst({ where: { NOMBRE_ROL: 'Secretaria' } }),
  ]);
  if (!director || director.roles?.NOMBRE_ROL !== 'Director Técnico' || !secretaryRole) {
    throw new Error('Falta Director o rol Secretaria en QA.');
  }
  let secretary;
  let notificationId;
  try {
    const passwordHash = await argon2.hash('QA-Only-2026!Notification', { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
    secretary = await prisma.usuarios.create({
      data: {
        NOMBRE_COMPLETO: 'Secretaria QA temporal',
        contrase_a: passwordHash,
        ID_ROL_FK: secretaryRole.ID_ROL_INCREMENT,
        CORREO_INSTITUCION: email,
        ESTADO: true,
        UPDATE_AT: new Date(),
        elminado: false,
        intentos: 0,
      },
    });
    let permissions = director.roles.PERMISOS_JSON;
    if (typeof permissions === 'string') permissions = JSON.parse(permissions);
    const token = makeJwt({
      sub: String(director.ID_USUARIO_AUTO_INCREMENT),
      sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
      user: {
        id: String(director.ID_USUARIO_AUTO_INCREMENT),
        permissions: { permisos: permissions?.permisos ?? {} },
      },
    }, process.env.AUTH_SECRET);
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const marker = `QA access probe ${Date.now()}`;

    // No Authorization header is intentionally sent to test route protection.
    const createdResponse = await fetch('http://127.0.0.1:3001/api/v1/notificaciones', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idUsuario: secretary.ID_USUARIO_AUTO_INCREMENT, mensaje: marker, modulo: 'QA', nivelPrioridad: 'BAJA' }),
    });
    const created = await createdResponse.json();
    if (createdResponse.ok) notificationId = created.data?.idNotificacion;

    const crossRead = await fetch(`http://127.0.0.1:3001/api/v1/notificaciones/${secretary.ID_USUARIO_AUTO_INCREMENT}?noVistas=true`, { headers });
    const readData = await crossRead.json();
    const crossReadFound = (readData.data ?? []).some((row) => row.idNotificacion === notificationId && row.mensaje === marker);
    let markReadStatus = 'not-run';
    let markReadMessage = '';
    let crossDeleteStatus = 'not-run';
    let crossDeleteMessage = '';
    if (notificationId) {
      const marked = await fetch(`http://127.0.0.1:3001/api/v1/notificaciones/${notificationId}/leida`, { method: 'PATCH', headers: { authorization: headers.authorization } });
      markReadStatus = String(marked.status);
      const markedBody = await marked.json().catch(() => ({}));
      markReadMessage = markedBody.message ?? markedBody.error ?? '';
      const deleted = await fetch(`http://127.0.0.1:3001/api/v1/notificaciones/${notificationId}`, { method: 'DELETE', headers: { authorization: headers.authorization } });
      crossDeleteStatus = String(deleted.status);
      const deletedBody = await deleted.json().catch(() => ({}));
      crossDeleteMessage = deletedBody.message ?? deletedBody.error ?? '';
      if (deleted.ok) notificationId = undefined;
    }
    console.log(`QA-NOT-ACL-01 unauthenticatedPost=${createdResponse.status} crossUserRead=${crossRead.status} markerVisible=${crossReadFound} markRead=${markReadStatus}:${String(markReadMessage).slice(0,120)} crossUserDelete=${crossDeleteStatus}:${String(crossDeleteMessage).slice(0,120)}`);
  } finally {
    if (notificationId) await prisma.notificaciones.deleteMany({ where: { ID_NOTIFICACION: notificationId } });
    if (secretary) {
      await prisma.audit_logs.deleteMany({ where: { USER_ID: secretary.ID_USUARIO_AUTO_INCREMENT } });
      await prisma.usuarios.delete({ where: { ID_USUARIO_AUTO_INCREMENT: secretary.ID_USUARIO_AUTO_INCREMENT } });
    }
  }
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-NOT-ACL-01 failed: ${error.message}`);
  process.exitCode = 1;
});
