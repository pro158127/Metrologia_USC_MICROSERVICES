import { FastifyInstance } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { requiredEnv } from '../lib/env.js';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { 
  internalHeadersSchema, 
  emitirSocketBodySchema, 
  successResponseSchema, 
  errorResponseSchema
} from './internal-schema.js';

export default async function internalRoutes(fastify: FastifyInstance) {
  const workerSecret = requiredEnv('INTERNAL_API_SECRET');
  // 1. Configuramos los compiladores en el contexto de este plugin
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  
  // 2. Inyectamos el Type Provider a una nueva instancia encapsulada
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/internal/emitir-socket',
    {
      schema: {
        summary: 'Emite un evento de WebSockets desde un Worker interno',
        tags: ['Internal'],
        headers: internalHeadersSchema,
        body: emitirSocketBodySchema,
        response: {
          200: successResponseSchema,
          403: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      // Validamos el secreto del worker por los headers tipados automáticamente
      const secret = request.headers['x-worker-secret'];
      const supplied = typeof secret === 'string' ? Buffer.from(secret) : Buffer.alloc(0);
      const expected = Buffer.from(workerSecret);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return reply.status(403).send({ error: 'Prohibido' });
      }

      // Desestructuramos los datos validados por Zod en request.body
      const { evento, payload, room } = request.body;

      const targetRoom = `user_room_${room}`;
      fastify.io.to(targetRoom).emit(evento, payload);
      request.log.info(`📡 Evento "${evento}" emitido a la sala privada: ${targetRoom}`);

      return reply.code(200).send({ success: true });
    }
  );
}
