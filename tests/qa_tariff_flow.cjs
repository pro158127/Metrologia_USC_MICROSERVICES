// Acceptance helper for the isolated QA Compose environment only.
// It creates a uniquely named synthetic tariff, exercises API date/status
// transitions, and removes only that fixture in a finally block.
const crypto = require('node:crypto');
const { PrismaClient } = require('../Backend/node_modules/@prisma/client');

const prisma = new PrismaClient();
const baseUrl = process.env.QA_API_URL || 'http://127.0.0.1:3001';

function jwt(payload, secret) {
  const enc = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = enc({ alg: 'HS256', typ: 'JWT' });
  const claims = enc({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });
  const body = `${header}.${claims}`;
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

async function main() {
  const users = await prisma.usuarios.findMany({
    where: { ESTADO: true, elminado: false },
    include: { roles: true },
  });
  const director = users.find((row) => row.roles?.NOMBRE_ROL === 'Director Técnico');
  if (!director) throw new Error('No hay usuario Director QA activo.');

  let permissions = director.roles.PERMISOS_JSON;
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  const sessionVersion = director.UPDATE_AT?.getTime() ?? 0;
  const token = jwt({
    sub: String(director.ID_USUARIO_AUTO_INCREMENT),
    sessionVersion,
    email: director.CORREO_INSTITUCION,
    name: director.NOMBRE_COMPLETO,
    role: director.roles.NOMBRE_ROL,
    user: {
      id: String(director.ID_USUARIO_AUTO_INCREMENT),
      email: director.CORREO_INSTITUCION,
      nombreCompleto: director.NOMBRE_COMPLETO,
      permissions: { permisos: permissions?.permisos ?? {} },
    },
  }, process.env.AUTH_SECRET);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const marker = `QA-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  let idTarifa;

  const request = async (path, method, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    return { status: response.status, data };
  };

  try {
    const created = await request('/api/v1/tarifas', 'POST', {
      magnitud: `QA Magnitud ${marker}`,
      tipoServicio: 'Calibración',
      instrumento: `QA instrumento ${marker}`,
      precioInicial: 125000,
      norma: 'QA',
    });
    if (created.status !== 200 || created.data?.ok !== true) {
      throw new Error(`create=${created.status}`);
    }
    idTarifa = created.data.data.idTarifa;
    const initial = created.data.data.historial?.[0];
    if (!initial || initial.precioU !== 125000 || initial.fechaFin !== null) {
      throw new Error('initial-history-invalid');
    }

    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
    const updated = await request(`/api/v1/tarifas/${idTarifa}/precio`, 'PUT', {
      idTarifa,
      nuevoPrecio: 145000,
      fechaInicio: start.toISOString(),
      fechaFin: end.toISOString(),
    });
    if (updated.status !== 200 || updated.data?.ok !== true) throw new Error(`price-update=${updated.status}`);
    const rows = updated.data.data.historial;
    const current = rows.find((row) => row.precioU === 145000);
    const previous = rows.find((row) => row.precioU === 125000);
    if (!current || !previous || new Date(previous.fechaFin).getTime() !== start.getTime() ||
        new Date(current.fechaInicio).getTime() !== start.getTime() ||
        new Date(current.fechaFin).getTime() !== end.getTime()) {
      throw new Error('history-boundaries-invalid');
    }

    const invalid = await request(`/api/v1/tarifas/${idTarifa}/precio`, 'PUT', {
      idTarifa,
      nuevoPrecio: 150000,
      fechaInicio: start.toISOString(),
    });
    if (invalid.status !== 409) throw new Error(`invalid-date=${invalid.status}`);

    const inactive = await request(`/api/v1/tarifas/${idTarifa}/estado`, 'PATCH', { nuevoEstado: 'INACTIVO' });
    if (inactive.status !== 200 || inactive.data?.data?.estado !== 'INACTIVO') throw new Error(`inactive=${inactive.status}`);
    const active = await request(`/api/v1/tarifas/${idTarifa}/estado`, 'PATCH', { nuevoEstado: 'ACTIVO' });
    if (active.status !== 200 || active.data?.data?.estado !== 'ACTIVO') throw new Error(`active=${active.status}`);

    console.log('QA-TAR-CRUD-01 create=200 history-update=200 prior-end=verified invalid-overlap=409 inactive-active=200/200');
  } finally {
    if (idTarifa) {
      await prisma.historial_tarifas.deleteMany({ where: { ID_TARIFA_FK: idTarifa } });
      await prisma.tarifas.delete({ where: { ID_TARIFA: idTarifa } });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`QA-TAR-CRUD-01 failed: ${error.message}`);
  process.exitCode = 1;
});
