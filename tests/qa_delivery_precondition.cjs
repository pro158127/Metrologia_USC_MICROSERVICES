// Read-only/negative acceptance probe against an isolated synthetic QA OT.
// The request intentionally stops at a missing payment precondition, before email work.
const crypto = require('node:crypto');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');
const prisma = new PrismaClient();

function makeJwt(payload, secret) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })}`;
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

async function main() {
  const [director, ot] = await Promise.all([
    prisma.usuarios.findFirst({ where: { ESTADO: true, elminado: false }, include: { roles: true } }),
    prisma.ordenes_trabajo.findUnique({ where: { CODIGO_OT: 'OT-26-0001B' }, select: { ID_ORDEN_TRABAJO: true, estado: true, estado_pago: true, VIGENTE: true } }),
  ]);
  if (!director || director.roles?.NOMBRE_ROL !== 'Director Técnico' || !ot?.VIGENTE) throw new Error('Falta el Director o la OT sintética vigente en QA.');
  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const token = makeJwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion: director.UPDATE_AT?.getTime() ?? 0,
    user: { id: String(director.ID_USUARIO_AUTO_INCREMENT), permissions: { permisos: permissions?.permisos ?? {} } },
  }, process.env.AUTH_SECRET);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  const contextResponse = await fetch(`http://127.0.0.1:3001/api/v1/ordenes/${ot.ID_ORDEN_TRABAJO}/documentos-envio`, { headers });
  const context = await contextResponse.json();
  if (!contextResponse.ok) throw new Error(`Context request returned ${contextResponse.status}.`);

  const sendResponse = await fetch(`http://127.0.0.1:3001/api/v1/ordenes/${ot.ID_ORDEN_TRABAJO}/enviar-certificados`, {
    method: 'POST', headers, body: JSON.stringify({}),
  });
  const sendBody = await sendResponse.json().catch(() => ({}));
  const after = await prisma.ordenes_trabajo.findUnique({ where: { ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO }, select: { estado: true, estado_pago: true } });
  console.log(JSON.stringify({
    case: 'QA-ENV-PRE-01',
    readStatus: contextResponse.status,
    certificates: context.data?.certificados?.length ?? null,
    receipts: context.data?.comprobantes?.length ?? null,
    preconditionStatus: sendResponse.status,
    preconditionMessage: String(sendBody.message ?? sendBody.error ?? '').slice(0, 120),
    rejectedByPrecondition: sendResponse.status === 409,
    orderUnchanged: after?.estado === ot.estado && after?.estado_pago === ot.estado_pago,
  }));
  if (sendResponse.status !== 409 || after?.estado !== ot.estado || after?.estado_pago !== ot.estado_pago) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect()).catch((error) => {
  console.error(`QA-ENV-PRE-01 failed: ${error.message}`);
  process.exitCode = 1;
});
