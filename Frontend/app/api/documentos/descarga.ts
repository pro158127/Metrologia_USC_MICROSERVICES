import { auth } from '@/app/Login/types/auth';
import { fastifyFetch } from '@/app/lib/api/fastifyClient';

export async function descargarDocumento(key: string): Promise<Response> {
  const session = await auth();
  if (!session?.user) return Response.json({ error: 'Debes iniciar sesión.' }, { status: 401 });

  const response = await fastifyFetch(
    session,
    `/api/v1/documentos/stream?key=${encodeURIComponent(key)}`,
    { tokenClaims: { purpose: 'document-preview', fileKey: key } },
    'no-store',
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; message?: string };
    return Response.json(
      { error: body.error ?? body.message ?? 'No se pudo descargar el archivo.' },
      { status: response.status, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const headers = new Headers({
    'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  });
  const disposition = response.headers.get('Content-Disposition');
  if (disposition) headers.set('Content-Disposition', disposition);
  return new Response(response.body, { status: 200, headers });
}
