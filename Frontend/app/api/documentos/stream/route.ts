import { descargarDocumento } from '../descarga';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get('key');
  if (!key || key.length > 1024) {
    return Response.json({ error: 'Ruta de archivo inválida.' }, { status: 400 });
  }
  return descargarDocumento(key);
}
