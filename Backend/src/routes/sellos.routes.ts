import { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../lib/errors.js';
import { assertAnyPermission, assertPermission } from '../lib/permissions.js';
import { composeCertificate } from '../services/pdf-stamper.service.js';
import {
  deleteObject,
  getObjectBuffer,
  getObjectWithMetadata,
  uploadBuffer,
} from '../lib/objectStorageClient.js';
import { getStampPdfQueue } from '../lib/queue/queue.js';
import { evaluarSellosOperativos } from '../services/sellos-readiness.service.js';
import { autorizarDocumento } from '../services/documento-acceso.service.js';
import { esAcreditado } from '../services/acreditacion.service.js';
import { FORMATOS_DOCUMENTO, validarArchivo } from '../lib/validar-archivo.js';
import {
  idParamSchema,
  jobIdParamSchema,
  plantillaSelloRawToDtoSchema,
  PlantillaSelloDto,
  respuestaEliminacionSchema,
  respuestaJobStatusSchema,
  respuestaPlantillaSelloSchema,
  respuestaPlantillasSellosSchema,
  respuestaSellosSchema,
  respuestaStampSchema,
  selloRawToDtoSchema,
} from './sellos.schemas.js';

const ALLOWED_MIMETYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];
const TEMPLATE_PREFIX = 'plantillas-sellos/';
const TEMP_INPUT_PREFIX = 'temp-inputs/';

function parseJsonField<T>(value: string | undefined, fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function conUrlFirmada(dto: PlantillaSelloDto): Promise<PlantillaSelloDto> {
  const templatePdfUrl = dto.templatePdfKey
    ? `/api/documentos/stream?key=${encodeURIComponent(dto.templatePdfKey)}` : null;
  return { ...dto, templatePdfUrl, templatePdfWidth: null, templatePdfHeight: null };
}

async function readMultipart(
  request: FastifyRequest
): Promise<{
  fields: Record<string, string>;
  fileBuffer: Buffer | null;
  fileMime: string | null;
  fileName: string | null;
}> {
  const fields: Record<string, string> = {};
  let fileBuffer: Buffer | null = null;
  let fileMime: string | null = null;
  let fileName: string | null = null;

  const parts = (request as any).parts();
  for await (const part of parts) {
    if (part.type === 'file') {
      fileBuffer = await part.toBuffer();
      fileMime = part.mimetype ?? null;
      fileName = part.filename ?? null;
    } else if (part.type === 'field') {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }
  return { fields, fileBuffer, fileMime, fileName };
}

export default async function sellosRoutes(fastify: FastifyInstance) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/v1/sellos/catalogo',
    {
      preHandler: [fastify.authenticate],
      schema: { response: { 200: respuestaSellosSchema } },
    },
    async () => {
      const sellos = await fastify.prisma.sellos.findMany({
        orderBy: { ID_SELLO: 'asc' },
      });
      return { ok: true as const, data: sellos.map((s) => selloRawToDtoSchema.parse(s)) };
    }
  );

  app.get(
    '/api/v1/sellos/estado',
    { preHandler: [fastify.authenticate] },
    async () => {
      const estado = await evaluarSellosOperativos(fastify.prisma);
      return { success: true as const, data: estado };
    }
  );

  app.get(
    '/api/v1/sellos',
    {
      preHandler: [fastify.authenticate],
      schema: { response: { 200: respuestaPlantillasSellosSchema } },
    },
    async (request) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const rows = await fastify.prisma.plantillas_sellos.findMany({
        orderBy: { ID_PLANTILLA_SELLO: 'asc' },
      });
      const data = await Promise.all(
        rows.map((row) => conUrlFirmada(plantillaSelloRawToDtoSchema.parse(row)))
      );
      return { ok: true as const, data };
    }
  );
  // ENDPOINT: Proxy para servir archivos del almacenamiento directamente al Frontend
  app.get(
    '/api/v1/sellos/ver/*',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      // Capturamos toda la ruta de la key que viene después de /ver/
      const key = (request.params as any)['*'];
      
      if (!key) {
        throw new AppError(400, 'Llave del archivo no proporcionada');
      }
      await autorizarDocumento(fastify.prisma, request, key);

      try {
        const { buffer, contentType } = await getObjectWithMetadata(key);
        const extension = key.split('.').pop()?.toLowerCase() ?? '';
        const mimePorExtension: Record<string, string> = {
          pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
        };
        const mime = contentType && ALLOWED_MIMETYPES.includes(contentType)
          ? contentType
          : (mimePorExtension[extension] ?? 'application/octet-stream');

        return reply
          .header('Content-Type', mime)
          .send(buffer);
      } catch (error) {
        console.error('Error sirviendo archivo del almacenamiento de objetos:', error);
        throw new AppError(404, 'Archivo no encontrado en el servidor de almacenamiento');
      }
    }
  );

  app.get(
    '/api/v1/sellos/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        response: { 200: respuestaPlantillaSelloSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const row = await fastify.prisma.plantillas_sellos.findUnique({
        where: { ID_PLANTILLA_SELLO: request.params.id },
      });
      if (!row) throw new AppError(404, 'Plantilla de sello no encontrada');
      return { ok: true as const, data: await conUrlFirmada(plantillaSelloRawToDtoSchema.parse(row)) };
    }
  );

  app.post(
    '/api/v1/sellos',
    {
      preHandler: [fastify.authenticate],
      schema: { response: { 201: respuestaPlantillaSelloSchema } },
    },
    async (request, reply) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const { fields, fileBuffer, fileMime, fileName } = await readMultipart(request);

      const nombre = fields.nombre || 'Sin nombre';
      const descripcion = fields.descripcion ?? null;
      const documentArea = parseJsonField<unknown>(fields.documentArea, null);
      const watermarkAreas = parseJsonField<unknown[]>(fields.watermarkAreas, []);

      let templatePdfKey: string | null = null;
      
      if (fileBuffer) {
        if (!fileMime || !ALLOWED_MIMETYPES.includes(fileMime)) {
          throw new AppError(415, 'La plantilla base debe ser un PDF o una imagen (PNG/JPG)');
        }
        await validarArchivo(fileBuffer, fileMime, fileName ?? '', FORMATOS_DOCUMENTO);
        
        // ✅ SANITIZACIÓN: Elimina espacios y caracteres especiales
        const originalName = (fileName || 'plantilla.pdf').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_\.-]/g, '');
        templatePdfKey = `${TEMPLATE_PREFIX}${randomUUID()}_${originalName}`;
        
        await uploadBuffer(templatePdfKey, fileBuffer, fileMime, { originalName });
      }

      const created = await fastify.prisma.plantillas_sellos.create({
        data: {
          NOMBRE: nombre,
          DESCRIPCION: descripcion,
          TEMPLATE_PDF_KEY: templatePdfKey,
          DOCUMENT_AREA: (documentArea as any) ?? Prisma.DbNull,
          WATERMARK_AREAS: (watermarkAreas as any) ?? Prisma.DbNull,
        },
      });

      return reply.code(201).send({
        ok: true as const,
        data: await conUrlFirmada(plantillaSelloRawToDtoSchema.parse(created)),
      });
    }
  );

  app.put(
    '/api/v1/sellos/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        response: { 200: respuestaPlantillaSelloSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const existing = await fastify.prisma.plantillas_sellos.findUnique({
        where: { ID_PLANTILLA_SELLO: request.params.id },
      });
      if (!existing) throw new AppError(404, 'Plantilla de sello no encontrada');

      const { fields, fileBuffer, fileMime, fileName } = await readMultipart(request);

      let templatePdfKey = existing.TEMPLATE_PDF_KEY;
      let uploadedReplacementKey: string | null = null;
      if (fileBuffer) {
        if (!fileMime || !ALLOWED_MIMETYPES.includes(fileMime)) {
          throw new AppError(415, 'La plantilla base debe ser un PDF o una imagen (PNG/JPG)');
        }
        await validarArchivo(fileBuffer, fileMime, fileName ?? '', FORMATOS_DOCUMENTO);
        
        // ✅ SANITIZACIÓN: Elimina espacios y caracteres especiales
        const originalName = (fileName || 'plantilla.pdf').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_\.-]/g, '');
        const newKey = `${TEMPLATE_PREFIX}${randomUUID()}_${originalName}`;
        
        await uploadBuffer(newKey, fileBuffer, fileMime, { originalName });
        templatePdfKey = newKey;
        uploadedReplacementKey = newKey;
      }

      const data: Prisma.plantillas_sellosUpdateInput = {
        NOMBRE: fields.nombre !== undefined ? fields.nombre || existing.NOMBRE : existing.NOMBRE,
        DESCRIPCION:
          fields.descripcion !== undefined ? fields.descripcion || null : existing.DESCRIPCION,
        TEMPLATE_PDF_KEY: templatePdfKey,
        UPDATED_AT: new Date(Math.max(Date.now(), existing.UPDATED_AT.getTime() + 1)),
      };
      if (fields.documentArea !== undefined) {
        const parsed = parseJsonField<unknown>(fields.documentArea, null);
        data.DOCUMENT_AREA = (parsed as any) ?? Prisma.DbNull;
      }
      if (fields.watermarkAreas !== undefined) {
        const parsed = parseJsonField<unknown[]>(fields.watermarkAreas, []);
        data.WATERMARK_AREAS = (parsed as any) ?? Prisma.DbNull;
      }

      let updated;
      try {
        updated = await fastify.prisma.plantillas_sellos.update({
          where: { ID_PLANTILLA_SELLO: request.params.id, UPDATED_AT: existing.UPDATED_AT },
          data,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          if (uploadedReplacementKey) {
            await deleteObject(uploadedReplacementKey)
              .catch((err) => request.log.warn({ err }, 'No se pudo retirar el sello descartado'));
          }
          throw new AppError(409, 'La plantilla de sello cambió durante la edición. Vuelva a abrirla.');
        }
        throw error;
      }
      if (uploadedReplacementKey && existing.TEMPLATE_PDF_KEY && existing.TEMPLATE_PDF_KEY !== uploadedReplacementKey) {
        try { await deleteObject(existing.TEMPLATE_PDF_KEY); } catch { /* conservar el nuevo aunque la limpieza del anterior falle */ }
      }
      return {
        ok: true as const,
        data: await conUrlFirmada(plantillaSelloRawToDtoSchema.parse(updated)),
      };
    }
  );

  app.delete(
    '/api/v1/sellos/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        response: { 200: respuestaEliminacionSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const existing = await fastify.prisma.plantillas_sellos.findUnique({
        where: { ID_PLANTILLA_SELLO: request.params.id },
      });
      if (!existing) throw new AppError(404, 'Plantilla de sello no encontrada');
      const eliminada = await fastify.prisma.plantillas_sellos.deleteMany({
        where: { ID_PLANTILLA_SELLO: request.params.id, UPDATED_AT: existing.UPDATED_AT },
      });
      if (!eliminada.count) throw new AppError(409, 'La plantilla de sello cambió. Vuelva a consultarla antes de eliminarla.');
      if (existing.TEMPLATE_PDF_KEY) {
        try {
          await deleteObject(existing.TEMPLATE_PDF_KEY);
        } catch {
          // no-op
        }
      }
      return { ok: true as const, data: { id: request.params.id } };
    }
  );

  app.post(
    '/api/v1/sellos/stamp',
    {
      preHandler: [fastify.authenticate],
      schema: { response: { 202: respuestaStampSchema } },
    },
    async (request, reply) => {
      assertAnyPermission(request, [
        ['firma_sello_y_certificacion', 'firmar_sellar_acreditados'],
        ['firma_sello_y_certificacion', 'firmar_sellar_no_acreditados'],
      ]);
      const { fields, fileBuffer, fileMime, fileName } = await readMultipart(request);

      const selloId = Number(fields.selloId);
      if (!selloId || selloId <= 0) {
        throw new AppError(400, 'selloId inválido');
      }
      if (!fileBuffer || !fileMime || !ALLOWED_MIMETYPES.includes(fileMime)) {
        throw new AppError(415, 'Debe adjuntarse un PDF (application/pdf)');
      }
      await validarArchivo(fileBuffer, fileMime, fileName ?? '', FORMATOS_DOCUMENTO);

      const sello = await fastify.prisma.plantillas_sellos.findUnique({
        where: { ID_PLANTILLA_SELLO: selloId },
      });
      if (!sello) {
        throw new AppError(404, 'Plantilla de sello no encontrada');
      }
      if (!sello.NOMBRE.toUpperCase().includes('ACREDITAD')) {
        throw new AppError(400, 'La plantilla no indica si corresponde a un servicio acreditado.');
      }
      assertPermission(request, 'firma_sello_y_certificacion', esAcreditado(sello.NOMBRE)
        ? 'firmar_sellar_acreditados' : 'firmar_sellar_no_acreditados');
      if (!sello.TEMPLATE_PDF_KEY) {
        throw new AppError(400, 'La plantilla no tiene un PDF base asignado');
      }

      // ✅ SANITIZACIÓN: Evitamos problemas en la cola BullMQ
      const inputFileName = (fileName || 'documento.pdf').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_\.-]/g, '');
      const tempInputKey = `${TEMP_INPUT_PREFIX}${randomUUID()}_${inputFileName}`;
      
      await uploadBuffer(tempInputKey, fileBuffer, fileMime, { originalName: inputFileName });

      const outputDocumentName = fields.outputDocumentName || inputFileName;

      const queue = getStampPdfQueue();
      const job = await queue.add('stamp-pdf', {
        selloId,
        tempInputKey,
        outputDocumentName,
        usuarioId: Number(request.user?.sub),
      });

      return reply.code(202).send({
        ok: true as const,
        data: { status: 'pending', jobId: job.id },
      });
    }
  );

  app.get(
    '/api/v1/sellos/job/:jobId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: jobIdParamSchema,
        response: { 200: respuestaJobStatusSchema },
      },
    },
    async (request) => {
      assertAnyPermission(request, [
        ['firma_sello_y_certificacion', 'firmar_sellar_acreditados'],
        ['firma_sello_y_certificacion', 'firmar_sellar_no_acreditados'],
      ]);
      const queue = getStampPdfQueue();
      const job = await queue.getJob(request.params.jobId);

      if (!job) throw new AppError(404, 'Job no encontrado');
      if (job.data.usuarioId !== Number(request.user?.sub)) throw new AppError(403, 'No tienes permiso para consultar este trabajo.');

      const state = await job.getState();

      if (state === 'completed') {
        const returnvalue = job.returnvalue as any;
        return {
          ok: true as const,
          data: { status: 'completed', outputKey: returnvalue?.outputKey ?? null },
        };
      }

      if (state === 'failed') {
        return {
          ok: true as const,
          data: { status: 'failed', error: job.failedReason || 'Procesamiento fallido' },
        };
      }

      return {
        ok: true as const,
        data: {
          status: state === 'active' ? 'processing' : state || 'pending',
          jobId: request.params.jobId,
        },
      };
    }
  );

  app.post(
    '/api/v1/sellos/preview-stamp',
    { preHandler: [fastify.authenticate] },
    async (request, reply) => {
      assertPermission(request, 'firma_sello_y_certificacion', 'configurar_sello_logo_plantilla');
      const fields: Record<string, string> = {};
      let documentBuffer: Buffer | null = null;
      let templateBuffer: Buffer | null = null;

      const parts = (request as any).parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (part.fieldname === 'templateFile') {
            templateBuffer = buf; 
          } else if (part.fieldname === 'documentFile' || part.fieldname === 'file') {
            documentBuffer = buf; 
          } else if (!documentBuffer) {
            documentBuffer = buf; 
          }
        } else if (part.type === 'field') {
          fields[part.fieldname] = String(part.value ?? '');
        }
      }

      console.log('--- DEBUG PREVIEW STAMP ---');
      console.log('Template Buffer Bytes:', templateBuffer?.length ?? 0);
      console.log('Document Buffer Bytes:', documentBuffer?.length ?? 0);
      console.log('Document Area:', fields.documentArea);

      if (!documentBuffer || documentBuffer.length === 0) {
        throw new AppError(400, 'Debe adjuntarse un archivo PDF de prueba válido.');
      }

      const documentArea = parseJsonField<any>(fields.documentArea, null);
      const watermarkAreas = parseJsonField<any[]>(fields.watermarkAreas, []);

      if (!documentArea) {
        throw new AppError(400, 'Debes trazar el área del documento en el mapeador antes de probar.');
      }

      const selloId = Number(fields.selloId);
      if (!templateBuffer && selloId && selloId > 0) {
        const sello = await fastify.prisma.plantillas_sellos.findUnique({
          where: { ID_PLANTILLA_SELLO: selloId },
        });
        
        if (sello && sello.TEMPLATE_PDF_KEY) {
          try {
            templateBuffer = await getObjectBuffer(sello.TEMPLATE_PDF_KEY);
          } catch (e) {
            console.error('Error al recuperar la plantilla del almacenamiento de objetos:', e);
          }
        }
      }

      if (!templateBuffer || templateBuffer.length === 0) {
        throw new AppError(400, 'No se encontró la plantilla PDF base en el servidor. Carga una plantilla en el mapeador.');
      }

      const result = await composeCertificate({
        templateBytes: templateBuffer,
        documentBytes: documentBuffer,
        layout: {
          documentArea,
          watermarkAreas,
          documentOpacity: 1,
        },
      });

      return reply
        .header('Content-Type', 'application/pdf')
        .send(Buffer.from(result.bytes));
    }
  );
}
