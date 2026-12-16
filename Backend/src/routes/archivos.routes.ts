import type { FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { generarUrlBodySchema, generarUrlResponseSchema } from './schema.sign_document.js';
import { autorizarDocumento } from '../services/documento-acceso.service.js';

export default async function archivosRoutes(fastify: FastifyInstance) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  app.post('/api/v1/archivos/generar-url', {
    preHandler: [fastify.authenticate],
    schema: { body: generarUrlBodySchema, response: { 200: generarUrlResponseSchema } },
  }, async (request) => {
    const { s3Key } = request.body;
    await autorizarDocumento(fastify.prisma, request, s3Key);
    return { ok: true as const, url: `/api/documentos/stream?key=${encodeURIComponent(s3Key)}` };
  });
}
