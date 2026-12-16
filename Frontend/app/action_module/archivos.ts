'use server';

import { auth } from '@/app/Login/types/auth';
import { fastifyRequest } from '@/app/lib/api/fastifyClient';

/**
 * Genera una URL de visualización/descarga que sirve el archivo a través del
 * proxy autenticado de Next.js en lugar de exponer URLs firmadas de
 * almacenamiento S3 compatible. Evita los problemas de firma/host del túnel y de CORS.
 */
export async function generarUrlArchivo(s3Key: string): Promise<string | null> {
  try {
    if (!s3Key.trim() || s3Key.length > 1024) return null;
    const session = await auth();
    if (!session?.user) return null;
    if (!s3Key.trim() || s3Key.length > 1024) return null;
    return `/api/documentos/stream?key=${encodeURIComponent(s3Key)}`;
  } catch (error) {
    console.error('Error al generar URL de archivo:', error);
    return null;
  }
}

export interface SubirArchivoResult {
  ok: boolean;
  rutaUrl?: string;
  error?: string;
}

/** Sube un archivo al almacenamiento S3 (con autenticación) y devuelve su key. */
export async function subirArchivoDocumento(
  file: File,
  nombreArchivo?: string
): Promise<SubirArchivoResult> {
  try {
    const session = await auth();
    const form = new FormData();
    form.append('file', file, file.name);
    if (nombreArchivo) form.append('nombreArchivo', nombreArchivo);

    const res = await fastifyRequest<{
      rutaUrl?: string;
      url?: string;
      data?: { rutaUrl?: string };
    }>(session, '/api/v1/documentos/upload', { method: 'POST', body: form });
    console.log('Respuesta de la API de subida de archivo:', res);
    const rutaUrl = res.rutaUrl ?? res.url ?? res.data?.rutaUrl;
    return { ok: true, rutaUrl };
  } catch (error) {
    console.error('Error al subir archivo:', error);
    return { ok: false, error: (error as Error).message };
  }
}
