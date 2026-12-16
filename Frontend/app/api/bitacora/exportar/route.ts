import { auth } from '@/app/Login/types/auth';
import { fastifyFetch } from '@/app/lib/api/fastifyClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Debes iniciar sesión.' }, { status: 401 });
  if (!session.user.permissions?.permisos?.administracion?.consultar_bitacora_auditoria) {
    return Response.json({ error: 'Sin permisos de auditoría.' }, { status: 403 });
  }
  const filtros = await request.json().catch(() => null);
  if (!filtros || typeof filtros !== 'object' || Array.isArray(filtros)) {
    return Response.json({ error: 'Filtros inválidos.' }, { status: 400 });
  }
  const response = await fastifyFetch(session, '/api/audit/export', { method: 'POST', body: filtros }, 'no-store');
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const nombre of ['Content-Type', 'Content-Disposition']) {
    const valor = response.headers.get(nombre);
    if (valor) headers.set(nombre, valor);
  }
  return new Response(response.body, { status: response.status, headers });
}
