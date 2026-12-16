import { FastifyInstance } from 'fastify';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../lib/errors.js';
import { assertAnyPermission, assertPermission } from '../lib/permissions.js';
import { s3Client, BUCKET_NAME } from '../lib/s3Client.js';
import {
  getSnapshotQueue,
  getRedisConnection,
  getTarifasQueue,
} from '../lib/queue/queue.js';
import { asegurarBucketExiste } from '../lib/s3Client.js';
import { FORMATO_XLSX, validarArchivo } from '../lib/validar-archivo.js';
import { evaluarPlantillasOperativas } from '../services/plantillas-readiness.service.js';
import {
  actualizarMappingBodySchema,
  consolidarTarifasBodySchema,
  crearPlantillaBodySchema,
  detallePlantillaQuerySchema,
  documentoRawToDtoSchema,
  idParamSchema,
  jobIdParamSchema,
  plantillaCompletaRawToDtoSchema,
  plantillaConDocumentoRawToDtoSchema,
  plantillaRawToDtoSchema,
  respuestaConsolidarTarifasSchema,
  respuestaEstadoJobTarifasSchema,
  respuestaListaPlantillasSchema,
  respuestaMappingSchema,
  respuestaNuevaVersionSchema,
  respuestaPlantillaCreadaSchema,
  respuestaPlantillaSchema,
  respuestaSnapshotJobStatusSchema,
  respuestaSnapshotSchema,
  snapshotParamsSchema,
  versionIdParamSchema,
  PlantillaIdParam,respuestaVersionSchema,
  plantillaIdParamSchema
} from '../routes/plantillas.schemas.js';

const SNAPSHOT_CACHE_PREFIX = 'univer:snapshot:';
const SNAPSHOT_JOB_PREFIX = 'univer:job:';

export default async function plantillasRoutes(fastify: FastifyInstance) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  

  app.post(
    '/api/v1/plantillas',
    {
      preHandler: [fastify.authenticate],
      schema: {
        body: crearPlantillaBodySchema,
        response: { 201: respuestaPlantillaCreadaSchema },
      },
    },
    async (request, reply) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const created = await fastify.prisma.plantillas.create({
        data: {
          MODULO: request.body.modulo,
          NOMBRE: request.body.nombre,
          ACTIVA: request.body.activa,
        },
      });
      return reply.code(201).send({
        success: true as const,
        data: plantillaRawToDtoSchema.parse(created),
      });
    }
  );

  app.get(
    '/api/v1/plantillas/:id',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        querystring: detallePlantillaQuerySchema,
        response: { 200: respuestaPlantillaSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const idPlantilla = request.params.id;

      if (idPlantilla <= 0) {
        throw new AppError(400, 'El idPlantilla es requerido y debe ser un número válido.');
      }

      const version = request.query.version ?? undefined;

      const plantilla = await fastify.prisma.plantillas.findUnique({
        where: { ID_PLANTILLA: idPlantilla },
        include: {
          version_plantillas: {
            where: version ? { VERSION: version } : undefined,
            orderBy: { VERSION: 'desc' },
            take: 1,
            include: {
              documentos: true,
            },
          },
        },
      });

      if (!plantilla) {
        throw new AppError(404, `No se encontró la plantilla con el ID: ${idPlantilla}`);
      }

      return { success: true as const, data: plantillaConDocumentoRawToDtoSchema.parse(plantilla) };
    }
  );

  app.get(
    '/api/v1/plantillas',
    {
      preHandler: [fastify.authenticate],
      schema: { response: { 200: respuestaListaPlantillasSchema } },
    },
    async (request) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const plantillas = await fastify.prisma.plantillas.findMany({
        orderBy: { ID_PLANTILLA: 'desc' },
        include: {
          version_plantillas: {
            orderBy: { VERSION: 'desc' },
            include: {
              documentos: true,
              usuarios: {
                select: { NOMBRE_COMPLETO: true },
              },
            },
          },
        },
      });
      return {
        success: true as const,
        data: plantillas.map((p) => plantillaCompletaRawToDtoSchema.parse(p)),
      };
    }
  );

  app.get(
    '/api/v1/plantillas/:id/version/:versionId/snapshot',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: snapshotParamsSchema,
        response: { 200: respuestaSnapshotSchema, 202: respuestaSnapshotSchema },
      },
    },
    async (request, reply) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const versionId = request.params.versionId;
      if (versionId <= 0) {
        throw new AppError(400, 'versionId inválido.');
      }

      const redis = getRedisConnection();
      const cacheKey = `${SNAPSHOT_CACHE_PREFIX}${versionId}`;

      const cached = await redis.get(cacheKey);
      if (cached) {
        return { success: true as const, data: { status: 'completed', snapshot: JSON.parse(cached) } };
      }

      const version = await fastify.prisma.version_plantillas.findUnique({
        where: { ID_VERSION_PLANTILLA: versionId },
        include: { documentos: true },
      });

      if (!version) {
        throw new AppError(404, 'Versión de plantilla no encontrada.');
      }
      if (!version.documentos) {
        throw new AppError(400, 'La versión no tiene un documento asociado.');
      }

      const jobKey = `${SNAPSHOT_JOB_PREFIX}${versionId}`;
      const inFlight = await redis.get(jobKey);
      if (inFlight) {
        return { success: true as const, data: { status: 'pending', jobId: inFlight } };
      }

      const queue = getSnapshotQueue();
      const job = await queue.add('generate-snapshot', {
        versionId,
        rutaUrl: version.documentos.RUTA_URL,
        fileName: version.documentos.NOMBRE,
      });

      await redis.set(jobKey, job.id ?? '', 'EX', 300);

      return reply.code(202).send({ success: true as const, data: { status: 'pending', jobId: job.id } });
    }
  );

  app.get(
    '/api/v1/plantillas/job/:jobId',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: jobIdParamSchema,
        response: { 200: respuestaSnapshotJobStatusSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const jobId = request.params.jobId;
      const queue = getSnapshotQueue();
      const job = await queue.getJob(jobId);

      if (!job) {
        throw new AppError(404, 'Job no encontrado.');
      }

      const state = await job.getState();
      const versionId = (job.data as any)?.versionId as number | undefined;

      if (state === 'completed') {
        if (versionId) {
          const redis = getRedisConnection();
          const cached = await redis.get(`${SNAPSHOT_CACHE_PREFIX}${versionId}`);
          await redis.del(`${SNAPSHOT_JOB_PREFIX}${versionId}`);
          if (cached) {
            return { success: true as const, data: { status: 'completed', snapshot: JSON.parse(cached) } };
          }
        }
        return { success: true as const, data: { status: 'completed', snapshot: job.returnvalue } };
      }

      if (state === 'failed') {
        if (versionId) {
          await getRedisConnection().del(`${SNAPSHOT_JOB_PREFIX}${versionId}`);
        }
        return {
          success: true as const,
          data: { status: 'failed', error: job.failedReason || 'Procesamiento fallido' },
        };
      }

      return { success: true as const, data: { status: state || 'pending', jobId } };
    }
  );

  app.put(
    '/api/v1/plantillas/version/:versionId/mapping',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: versionIdParamSchema,
        body: actualizarMappingBodySchema.optional(),
        response: { 200: respuestaMappingSchema },
      },
    },
    async (request) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const versionId = request.params.versionId;
      const { version, mappingConfig, inputSchema } = request.body ?? {};

      if (versionId <= 0) {
        throw new AppError(400, 'versionId inválido.');
      }
      if (mappingConfig === undefined || mappingConfig === null) {
        throw new AppError(400, 'mappingConfig es requerido.');
      }

      const result = await fastify.prisma.$transaction(async (tx) => {
        const updated = await tx.version_plantillas.updateMany({
          where: {
            ID_VERSION_PLANTILLA: versionId,
            ...(typeof version === 'number' ? { VERSION: version } : {}),
          },
          data: {
            MAPPING_CONFIG: mappingConfig as any,
            ...(inputSchema !== undefined && inputSchema !== null
              ? { INPUT_SCHEMA: inputSchema as any }
              : {}),
          },
        });

        if (updated.count === 0) {
          const current = await tx.version_plantillas.findUnique({
            where: { ID_VERSION_PLANTILLA: versionId },
            select: { VERSION: true },
          });
          if (!current) return { notFound: true };
          return { conflict: true, currentVersion: current.VERSION };
        }

        const fresh = await tx.version_plantillas.findUnique({
          where: { ID_VERSION_PLANTILLA: versionId },
        });
        return { updated: fresh };
      });

      if ((result as any).notFound) {
        throw new AppError(404, 'Versión de plantilla no encontrada.');
      }
      if ((result as any).conflict) {
        throw new AppError(
          409,
          'La versión del documento cambió en la base de datos. Recarga la página e intenta de nuevo.',
          (result as any).currentVersion
        );
      }

      return { success: true as const, data: (result as any).updated };
    }
  );

app.post(
    '/api/v1/plantillas/:id/version',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: idParamSchema,
        response: { 201: respuestaNuevaVersionSchema },
      },
    },
    async (request, reply) => {
      assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
      const idPlantilla = request.params.id;
      if (idPlantilla <= 0) {
        throw new AppError(400, 'idPlantilla inválido.');
      }

      const data = await (request as any).file();
      if (!data) {
        throw new AppError(400, 'No se adjuntó ningún archivo.');
      }

      const buffer = await data.toBuffer();
      await validarArchivo(buffer, data.mimetype, data.filename, [FORMATO_XLSX]);
      const fileName = (data.fields?.fileName as any)?.value || data.filename || 'plantilla.xlsx';
      const templateType = (data.fields?.templateType as any)?.value || null;
      const inputSchemaRaw = (data.fields?.inputSchema as any)?.value || null;

      // 1. Sanitización: limpiamos el nombre del archivo para el almacenamiento S3-compatible.
      const safeFileName = fileName
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9.-]/g, "_");

      let inputSchemaRecibido: unknown;
      if (inputSchemaRaw) {
        try {
          inputSchemaRecibido = JSON.parse(inputSchemaRaw);
        } catch {
          throw new AppError(400, 'inputSchema inválido: debe ser un JSON válido.');
        }
      }
      await asegurarBucketExiste().catch((err) => {
        request.log.error(err, 'Error al asegurar que el bucket exista');
        throw new AppError(500, 'Error interno al preparar el almacenamiento de archivos.');
      });

      // 💡 2. Usamos safeFileName en lugar de fileName para la ruta de S3
      const s3Key = `documentos/templates/${randomUUID()}_${safeFileName}`;
      
    const uploadCommand = new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: s3Key,
        Body: buffer,
        ContentType:
          data.mimetype || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        // 💡 AQUÍ ESTÁ EL CAMBIO: Codificamos el nombre para que HTTP no explote con la "ó" y los espacios
        Metadata: { originalName: encodeURIComponent(fileName) },
      });
      await s3Client.send(uploadCommand);

      const createdOrUpdated = await fastify.prisma.$transaction(async (tx) => {
        const [plantilla] = await tx.$queryRaw<{ ID_PLANTILLA: number }[]>`SELECT "ID_PLANTILLA" FROM plantillas WHERE "ID_PLANTILLA" = ${idPlantilla} FOR UPDATE`;
        if (!plantilla) throw new AppError(404, 'Plantilla no encontrada.');
        const latestVersionRecord = await tx.version_plantillas.findFirst({
          where: { ID_PLANTILLA_FK: idPlantilla },
          orderBy: [{ VERSION: 'desc' }, { ID_VERSION_PLANTILLA: 'desc' }],
        });
        const lastVersionNum = latestVersionRecord?.VERSION ?? 0;
        const isOrphan = latestVersionRecord && latestVersionRecord.ID_DOCUMENTOS_FK === null;
        const targetVersionNum = isOrphan ? lastVersionNum : lastVersionNum + 1;
        let inputSchema = inputSchemaRecibido === undefined ? latestVersionRecord?.INPUT_SCHEMA : inputSchemaRecibido;
        if (templateType && inputSchema && typeof inputSchema === 'object' && !Array.isArray(inputSchema)) {
          inputSchema = { ...inputSchema, templateType };
        }
        const doc = await tx.documentos.create({
          data: {
            NOMBRE: fileName, // 💡 3. Aquí mantenemos el nombre original con tildes para la BD
            RUTA_URL: s3Key,
            PROVEEDOR: 'LOCAL',
            MIME_TYPE:
              data.mimetype || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ID_PLANTILLA_FK: idPlantilla,
          },
        });

        await tx.version_documentos.create({
          data: {
            ID_DOCUMENTO_FK: doc.ID_DOCUMENTO,
            VERSION: targetVersionNum,
            RUTA_URL: s3Key,
            usuario_fk: Number(request.user?.sub ?? 0),
          },
        });

        if (isOrphan) {
          return tx.version_plantillas.update({
            where: { ID_VERSION_PLANTILLA: latestVersionRecord.ID_VERSION_PLANTILLA },
            data: {
              ID_DOCUMENTOS_FK: doc.ID_DOCUMENTO,
              INPUT_SCHEMA: (inputSchema as any) ?? latestVersionRecord.INPUT_SCHEMA,
              ID_USUARIO_CREADOR_FK: Number(request.user?.sub ?? 0),
            },
          });
        } else {
          return tx.version_plantillas.create({
            data: {
              ID_PLANTILLA_FK: idPlantilla,
              VERSION: targetVersionNum,
              INPUT_SCHEMA: (inputSchema as any) ?? Prisma.DbNull,
              MAPPING_CONFIG: Prisma.DbNull,
              ID_USUARIO_CREADOR_FK: Number(request.user?.sub ?? 0),
              ID_DOCUMENTOS_FK: doc.ID_DOCUMENTO,
            },
          });
        }
      }).catch(async (error) => {
        if (error instanceof AppError) {
          await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: s3Key }))
            .catch((err) => request.log.warn({ err, s3Key }, 'No se pudo retirar el archivo de plantilla descartado'));
        }
        throw error;
      });

      try {
        const queue = getSnapshotQueue();
        await queue.add('generate-snapshot', {
          versionId: createdOrUpdated.ID_VERSION_PLANTILLA,
          rutaUrl: s3Key,
          fileName, // Enviamos el nombre original al worker
        });
      } catch (e) {
        request.log.error(e, 'No se pudo encolar el snapshot de la nueva versión');
      }

      const versionConDocumento = await fastify.prisma.version_plantillas.findUnique({
        where: { ID_VERSION_PLANTILLA: createdOrUpdated.ID_VERSION_PLANTILLA },
        include: { documentos: true },
      });

      return reply.code(201).send({
        success: true as const,
        data: {
          idVersionPlantilla: createdOrUpdated.ID_VERSION_PLANTILLA,
          idPlantilla: createdOrUpdated.ID_PLANTILLA_FK,
          version: createdOrUpdated.VERSION,
          inputSchema: createdOrUpdated.INPUT_SCHEMA ?? null,
          mappingConfig: createdOrUpdated.MAPPING_CONFIG ?? null,
          createdAt: createdOrUpdated.CREATED_AT,
          documento: versionConDocumento?.documentos
            ? documentoRawToDtoSchema.parse(versionConDocumento.documentos)
            : null,
        },
      });
    }
  );

  app.post(
    '/api/v1/plantillas/version/:versionId/consolidar',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: versionIdParamSchema,
        body: consolidarTarifasBodySchema,
        response: { 202: respuestaConsolidarTarifasSchema },
      },
    },
    async (request, reply) => {
      assertPermission(request, 'cotizaciones', 'gestionar_catalogo_tarifas');
      const versionId = request.params.versionId;
      const { mapeoConfig } = request.body;

      if (versionId <= 0) {
        throw new AppError(400, 'versionId inválido.');
      }

      const version = await fastify.prisma.version_plantillas.findFirst({
        where: { ID_VERSION_PLANTILLA: versionId  },
        include: { documentos: true ,
        },
        orderBy:{
          VERSION:'desc'
        }

        
      });

      if (!version) {
        throw new AppError(404, 'Versión de plantilla no encontrada.');
      }
      if (!version.documentos) {
        throw new AppError(400, 'La versión no tiene un documento Excel asociado.');
      }

     const tieneColumnaBase =
        (typeof mapeoConfig.columnas.magnitud === 'string' && mapeoConfig.columnas.magnitud.trim() !== '') ||
        (typeof mapeoConfig.columnas.instrumento === 'string' && mapeoConfig.columnas.instrumento.trim() !== '');

      if (!tieneColumnaBase) {
        throw new AppError(
          400,
          'Debe mapearse al menos la columna de magnitud o de instrumento.'
        );
      }

      // 2. Ajuste para los precios (recuerda que antes lo cambiamos a un array llamado columnasPrecios)
      const tienePrecios = mapeoConfig.columnasPrecios && mapeoConfig.columnasPrecios.length > 0;

      if (!tienePrecios) {
        throw new AppError(400, 'Debe mapearse al menos una columna de precios.'); 
      }

      const jobId = randomUUID();
      const reserva = await fastify.prisma.version_plantillas.updateMany({
        where: {
          ID_VERSION_PLANTILLA: versionId,
          ESTADO: version.ESTADO,
          JOB_ID: version.JOB_ID,
          OR: [{ ESTADO: { not: 'PROCESANDO' } }, { JOB_ID: null }],
        },
        data: {
          MAPEO_CONFIG: mapeoConfig as Prisma.InputJsonValue,
          ESTADO: 'PROCESANDO',
          JOB_ID: jobId,
          ERROR_LOG: null,
          PROCESADO_EN: null,
        },
      });

      if (!reserva.count) {
        throw new AppError(409, 'La versión ya se está procesando o su estado cambió. Consulta el estado antes de reintentar.');
      }

      try {
        await getTarifasQueue().add('consolidar-tarifas', {
          versionId,
          rutaUrl: version.documentos.RUTA_URL,
          fileName: version.documentos.NOMBRE,
          mapeoConfig,
          clientIp: request.user?.clientIp ?? request.ip,
        }, { jobId });
      } catch (error) {
        await fastify.prisma.version_plantillas.updateMany({
          where: { ID_VERSION_PLANTILLA: versionId, ESTADO: 'PROCESANDO', JOB_ID: jobId },
          data: {
            ESTADO: 'ERROR',
            ERROR_LOG: 'No se pudo encolar el job de consolidación de tarifas.',
          },
        });
        request.log.error(error, 'Fallo al encolar consolidar-tarifas');
        throw new AppError(500, 'No se pudo encolar el job de consolidación de tarifas.');
      }

      return reply.code(202).send({
        success: true,
        data: { estado: 'PROCESANDO', jobId },
      });
    }
  );

  app.get(
    '/api/v1/plantillas/version/:versionId/estado-job',
    {
      preHandler: [fastify.authenticate],
      schema: {
        params: versionIdParamSchema,
        response: { 200: respuestaEstadoJobTarifasSchema },
      },
    },
    async (request) => {
      const versionId = request.params.versionId;
      if (versionId <= 0) {
        throw new AppError(400, 'versionId inválido.');
      }

      let version = await fastify.prisma.version_plantillas.findUnique({
        where: { ID_VERSION_PLANTILLA: versionId },
        select: { ESTADO: true, ERROR_LOG: true, PROCESADO_EN: true, JOB_ID: true },
      });

      if (!version) {
        throw new AppError(404, 'Versión de plantilla no encontrada.');
      }

      if (version.ESTADO === 'PROCESANDO') {
        const job = version.JOB_ID ? await getTarifasQueue().getJob(version.JOB_ID) : undefined;
        const estadoJob = await job?.getState();
        if (!version.JOB_ID || estadoJob === 'failed' || estadoJob === 'completed') {
          await fastify.prisma.version_plantillas.updateMany({
            where: { ID_VERSION_PLANTILLA: versionId, ESTADO: 'PROCESANDO', JOB_ID: version.JOB_ID },
            data: {
              ESTADO: 'ERROR',
              ERROR_LOG: job?.failedReason || 'No hay un trabajo activo para esta importación.',
            },
          });
        }

        version = await fastify.prisma.version_plantillas.findUniqueOrThrow({
          where: { ID_VERSION_PLANTILLA: versionId },
          select: { ESTADO: true, ERROR_LOG: true, PROCESADO_EN: true, JOB_ID: true },
        });
      }

      return {
        success: true as const,
        data: {
          estado: version.ESTADO,
          errorLog: version.ERROR_LOG ?? null,
          procesadoEn: version.PROCESADO_EN ?? null,
        },
      };
    }
  );


  app.get(
  '/api/v1/plantillas/:plantillaId/version',
  {
    preHandler: [fastify.authenticate],
    schema: {
      params: plantillaIdParamSchema, 
      response: { 200: respuestaVersionSchema },
    },
  },
     async (request) => {
    assertPermission(request, 'administracion', 'configurar_plantillas_documentos');
    // 1. Captura y validación del parámetro
    const plantillaId = Number(request.params.plantillaId);
    
    if (plantillaId <= 0 || isNaN(plantillaId)) {
      throw new AppError(400, 'plantillaId inválido.');
    }

    // 2. Consulta a la base de datos
    const version = await fastify.prisma.version_plantillas.findFirst({
      where: { ID_PLANTILLA_FK: plantillaId },
      orderBy: { VERSION: 'desc' }, 
    });
    
    // 3. Manejo de caso donde no existe ninguna versión
    if (!version) {
      throw new AppError(404, 'No se encontraron versiones para esta plantilla.');
    }

    // AGREGADO: Validar que el campo MAPPING_CONFIG no sea null en la base de datos
    if (!version.MAPPING_CONFIG) {
      throw new AppError(400, 'La versión no tiene un MAPPING_CONFIG asociado.');
    }
    
    // 4. Retorno exitoso
    return {
      success: true as const,
      // Devolvemos el objeto version completo para que coincida con lo que espera tu frontend
      data: version, 
    };
  }
);

  app.get(
    '/api/v1/plantillas/estado',
    { preHandler: [fastify.authenticate] },
    async (request) => {
      assertAnyPermission(request, [
        ['administracion', 'configurar_plantillas_documentos'],
        ['cotizaciones', 'crear_editar'],
        ['recepcion_de_equipos', 'registrar'],
        ['ordenes_de_trabajo', 'crear_editar'],
        ['ordenes_de_trabajo', 'asignar_tecnico'],
      ]);
      const estado = await evaluarPlantillasOperativas(fastify.prisma);
      return { success: true as const, data: estado };
    }
  );

}

