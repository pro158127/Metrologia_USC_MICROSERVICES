import { z } from 'zod';

// 1. Esquema para los Headers (Seguridad)
export const internalHeadersSchema = z.object({
  // Usamos .min(1) para garantizar que exista y no esté vacío
  'x-worker-secret': z.string().min(1, "El header de seguridad es obligatorio"), 
});

// 2. Esquema para el Body
export const emitirSocketBodySchema = z.object({
  evento: z.literal('job_plantilla_terminado'),
  payload: z.object({
    idVersion: z.number().int().positive(),
    mensaje: z.string().max(500),
    status: z.literal('COMPLETADO'),
  }).strict(),
  room: z.string().regex(/^\d+$/),
});
export type EmitirSocketBody = z.infer<typeof emitirSocketBodySchema>;

// 3. Esquemas de Respuesta
export const successResponseSchema = z.object({
  success: z.boolean(),
});

export const errorResponseSchema = z.object({
  error: z.string(),
});
