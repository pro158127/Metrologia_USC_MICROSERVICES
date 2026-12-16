import { FastifyInstance, FastifyReply } from 'fastify';
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { s3Client, BUCKET_NAME, streamToBuffer } from '../lib/s3Client.js';
import { AppError } from '../lib/errors.js';
import { randomUUID } from 'node:crypto';
import { autorizarDocumento } from '../services/documento-acceso.service.js';
import { FORMATOS_DOCUMENTO, FORMATO_XLS, FORMATO_XLSX, validarArchivo } from '../lib/validar-archivo.js';

/**
 * Sanitiza nombres de archivo para generar keys compatibles con S3.
 * Remueve tildes, convierte espacios/caracteres especiales a guiones bajos.
 */
function sanitizeFileName(fileName: string): string {
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '';
  const baseName = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName;

  const cleanBase = baseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Elimina acentos/tildes
    .replace(/[^a-zA-Z0-9_-]/g, '_')  // Remueve espacios y caracteres especiales
    .replace(/_+/g, '_');           // Evita guiones bajos repetidos

  return `${cleanBase}${extension}`;
}

/** Descarga el objeto completo antes de responder para conservar el flujo previo. */
async function streamArchivo(fastify: FastifyInstance, key: string, reply: FastifyReply): Promise<void> {
  const getCommand = new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key });
  const s3Response = await s3Client.send(getCommand);

  if (!s3Response.Body) throw new AppError(400, 'El archivo recuperado está vacío');

  const buffer = await streamToBuffer(s3Response.Body as Readable);
  const contentType = s3Response.ContentType || 'application/octet-stream';

  let originalFilename = key.split('/').pop() || 'archivo';
  if (s3Response.Metadata?.originalname) {
    try {
      originalFilename = Buffer.from(s3Response.Metadata.originalname, 'base64').toString('utf-8');
    } catch {
      // Fallback si la decodificación falla
    }
  }

  const encodedFilename = encodeURIComponent(originalFilename);

  reply.header('Content-Type', contentType);
  reply.header(
    'Content-Disposition',
    `inline; filename="${sanitizeFileName(originalFilename)}"; filename*=UTF-8''${encodedFilename}`
  );
  reply.header('Cache-Control', 'private, no-store');
  reply.header('Referrer-Policy', 'no-referrer');

  void reply.send(buffer);
}

export default async function documentosRoutes(fastify: FastifyInstance) {
  fastify.post(
    '/api/v1/documentos/upload',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
    const data = await (request as any).file();
    if (!data) throw new AppError(400, 'No se ha adjuntado ningún archivo');

    const ALLOWED = [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/jpg',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
       'application/wps-office.xlsx'
,      'application/vnd.ms-excel',
      'application/octet-stream',
    ];
    if (!ALLOWED.includes(data.mimetype)) {
      throw new AppError(415, `Tipo de archivo no permitido: ${data.mimetype}`);
    }

    const buffer = await data.toBuffer();
    const mimeValidado = await validarArchivo(buffer, data.mimetype, data.filename, [...FORMATOS_DOCUMENTO, FORMATO_XLSX, FORMATO_XLS]);
    const customFileName = (data.fields?.nombreArchivo as any)?.value;
    const rawFileName = customFileName || data.filename;

    // Sanitización del nombre para la clave de S3
    const safeFileName = sanitizeFileName(rawFileName);
    const s3Key = `documentos/usuario-${Number(request.user?.sub)}/${randomUUID()}_${safeFileName}`;

    const uploadCommand = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: s3Key,
      Body: buffer,
      ContentType: mimeValidado,
      Metadata: {
        // Guardamos el nombre raw codificado en base64 para evitar Signature Errors en los Metadata headers de S3
        originalname: Buffer.from(rawFileName).toString('base64'),
      },
    });

    try {
      await s3Client.send(uploadCommand);
    } catch (error) {
      request.log.error(error);
      throw new AppError(500, 'Error interno al subir el archivo a almacenamiento');
    }

    return reply.code(201).send({ rutaUrl: s3Key });
  });

  fastify.get(
    '/api/v1/documentos/ver/*',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
    const rutaUrl = (request.params as any)['*'];

    if (!rutaUrl) throw new AppError(400, 'Ruta de archivo no proporcionada');
    await autorizarDocumento(fastify.prisma, request, rutaUrl);

    try {
      const getCommand = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: rutaUrl,
      });

      const s3Response = await s3Client.send(getCommand);

      if (!s3Response.Body) throw new AppError(400, 'El archivo recuperado está vacío');

      const buffer = await streamToBuffer(s3Response.Body as Readable);

      const contentType = s3Response.ContentType || 'application/octet-stream';
      
      // Decodificamos el nombre original guardado en metadata o fallback al nombre sanitizado
      let originalFilename = rutaUrl.split('/').pop() || 'archivo';
      if (s3Response.Metadata?.originalname) {
        try {
          originalFilename = Buffer.from(s3Response.Metadata.originalname, 'base64').toString('utf-8');
        } catch {
          // Fallback si la decodificación falla
        }
      }

      const encodedFilename = encodeURIComponent(originalFilename);

      reply.header('Content-Type', contentType);
      reply.header(
        'Content-Disposition',
        `inline; filename="${sanitizeFileName(originalFilename)}"; filename*=UTF-8''${encodedFilename}`
      );
      reply.header('Cache-Control', 'private, no-store');

      return reply.send(buffer);
    } catch (error) {
      if (error instanceof AppError) throw error;
      request.log.error(error);
      const s3Error = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (s3Error.name === 'NoSuchKey' || s3Error.$metadata?.httpStatusCode === 404) {
        throw new AppError(404, 'Archivo no encontrado en el servidor de objetos');
      }
      throw new AppError(500, 'Error al procesar la descarga del archivo');
    }
  });

  // ==========================================================================
  // GET /api/v1/documentos/stream?key=<s3Key> (JWT en Authorization).
  // Sirve el binario solo a una sesión autenticada con un token acotado a esta key.
  // ==========================================================================
  fastify.get(
    '/api/v1/documentos/stream',
    {
      preHandler: [fastify.authenticate],
    },
    async (request, reply) => {
      const { key } = (request.query ?? {}) as { key?: string };
      if (!key) throw new AppError(400, 'Ruta de archivo no proporcionada');
      const claims = request.user as { purpose?: string; fileKey?: string };
      if (claims.purpose !== 'document-preview' || claims.fileKey !== key) {
        throw new AppError(403, 'El token no autoriza este archivo.');
      }
      await autorizarDocumento(fastify.prisma, request, key);

      try {
        await streamArchivo(fastify, key, reply);
      } catch (error) {
        if (error instanceof AppError) throw error;
        request.log.error(error);
        const s3Error = error as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (s3Error.name === 'NoSuchKey' || s3Error.$metadata?.httpStatusCode === 404) {
          throw new AppError(404, 'Archivo no encontrado en el servidor de objetos');
        }
        throw new AppError(500, 'Error al procesar la descarga del archivo');
      }
    }
  );
}
