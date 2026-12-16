import { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { assertPermission } from '../lib/permissions.js';
import { bloquearFlujoTecnicoOT, cabeceraRecepcionLista, evaluarTransicionesOT, instrumentoListoParaAsignar, vincularUnidadRecepcion } from '../services/ot-fsm.service.js';
import { registrarBitacora } from '../services/bitacora.service.js';
import { deleteObject, uploadBuffer } from '../lib/objectStorageClient.js';
import { validarArchivo } from '../lib/validar-archivo.js';

const idInstrumentoParamsSchema = z.object({ idInstrumento: z.coerce.number() });

type EstadoInstrumento = 'Pendiente' | 'Adjuntado' | 'En revisión' | 'Devuelto' | 'Firmado';

function sanitizeFileName(fileName: string): string {
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '';
  const baseName = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName;
  const cleanBase = baseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_');
  return `${cleanBase}${extension}`;
}

/**
 * Carga el detalle de recepción con su OT y valida que el instrumento esté
 * asignado al técnico autenticado. Lanza 403 si no lo está.
 */
async function cargarDetalleAsignado(
  db: Pick<Prisma.TransactionClient, 'recepcion_equipo_detalles'>,
  idInstrumento: number,
  idUsuario: number
) {
  const detalle = await db.recepcion_equipo_detalles.findUnique({
    where: { ID_INSTRUMENTO: idInstrumento },
    include: {
      calibraciones: { include: { certificados: { include: { documentos: { select: { RUTA_URL: true } } } } } },
      recepciones_equipo: {
        include: { ordenes_trabajo: { include: { orden_trabajo_detalles: true } } },
      },
    },
  });
  if (!detalle) throw new AppError(404, 'Instrumento no encontrado en recepción');

  const ot = detalle.recepciones_equipo?.ordenes_trabajo ?? null;
  const activos = ot?.orden_trabajo_detalles.filter((unidad) => unidad.activacion !== false) ?? [];
  const otDet = vincularUnidadRecepcion(detalle, activos);
  if (!otDet || otDet.asignado !== idUsuario || detalle.activacion === false ||
      !detalle.recepciones_equipo?.VIGENTE || detalle.recepciones_equipo.activacion === false ||
      ot?.VIGENTE === false) {
    throw new AppError(403, 'El instrumento no está asignado a este técnico en una recepción vigente.');
  }
  if (!cabeceraRecepcionLista(detalle.recepciones_equipo) || !instrumentoListoParaAsignar(detalle)) {
    throw new AppError(409, 'Completa la estampilla y los cuatro campos del IBC de entrada; si hay una condición en rojo, describe el hallazgo antes de adjuntar la calibración.');
  }

  return { detalle, ot };
}

export default async function calibracionesRoutes(fastify: FastifyInstance) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  // ==========================================================================
  // GET /api/v1/calibraciones/mis-instrumentos
  // Devuelve únicamente los instrumentos asignados al técnico autenticado.
  // ==========================================================================
  app.get(
    '/api/v1/calibraciones/mis-instrumentos',
    { preHandler: [fastify.authenticate] },
    async (request) => {
      const tecnicoId = Number(request.user?.sub ?? 0);
      if (!tecnicoId) throw new AppError(401, 'Técnico no identificado');

      // Instrumentos de OT asignados al técnico (ignorando inactivos).
      const detallesOT = await fastify.prisma.orden_trabajo_detalles.findMany({
        where: {
          asignado: tecnicoId,
          ordenes_trabajo: { VIGENTE: true },
          OR: [{ activacion: true }, { activacion: null }],
        },
        include: {
          ordenes_trabajo: {
            include: {
              clientes: true,
              recepciones_equipo: {
                where: { VIGENTE: true, activacion: true },
                orderBy: [{ VERSION: 'desc' }, { ID_RECEPCION: 'desc' }],
                take: 1,
                include: {
                  recepcion_equipo_detalles: { where: { OR: [{ activacion: true }, { activacion: null }] } },
                },
              },
            },
          },
        },
      });

      // Correlacionar con los detalles de recepción
      const filas = detallesOT.flatMap((detOT) => {
        const ot = detOT.ordenes_trabajo;
        const recepcion = ot.recepciones_equipo[0];
        if (!cabeceraRecepcionLista(recepcion)) return [];
        const recibidos = recepcion?.recepcion_equipo_detalles ?? [];
        const recDet = vincularUnidadRecepcion(detOT, recibidos);
        return recDet && instrumentoListoParaAsignar(recDet) ? [{ detOT, ot, recDet }] : [];
      });

      const instrumentoIds = filas
        .map((f) => f.recDet?.ID_INSTRUMENTO)
        .filter((v): v is number => typeof v === 'number');

      const calibraciones = instrumentoIds.length
        ? await fastify.prisma.calibraciones.findMany({
            where: { ID_INSTRUMENTO_FK: { in: instrumentoIds } },
            include: {
              certificados: {
                include: {
                  documentos: true,
                  historial_devoluciones_informes: { include: { usuarios: true } },
                },
              },
            },
          })
        : [];

      const calPorInstrumento = new Map(
        calibraciones.map((c) => [c.ID_INSTRUMENTO_FK, c])
      );

      return filas.map(({ detOT, ot, recDet }) => {
        const cal = recDet ? calPorInstrumento.get(recDet.ID_INSTRUMENTO) : undefined;
        const cert = cal?.certificados ?? null;

        let status: EstadoInstrumento = 'Pendiente';
        if (cert) {
          if (cert.ESTADO_REVISION === 'APROBADO') status = 'Firmado';
          else if (cert.ESTADO_REVISION === 'RECHAZADO') status = 'Devuelto';
          else status = 'En revisión';
        } else if (cal) {
          status = 'Adjuntado';
        }

        return {
          id: String(recDet?.ID_INSTRUMENTO ?? detOT.ID_DETALLE),
          idInstrumento: recDet?.ID_INSTRUMENTO ?? null,
          idCalibracion: cal?.ID_CALIBRACION ?? null,
          idCertificado: cert?.ID_CERTIFICADO ?? null,
          idOrdenTrabajo: ot?.ID_ORDEN_TRABAJO ?? null,
          estampilla: recDet?.ESTAMPILLA ?? '—',
          workOrder: ot?.CODIGO_OT ?? '—',
          equipment: recDet?.INSTRUMENTO ?? detOT.INSTRUMENTO ?? '—',
          client: ot?.clientes?.RAZON_SOCIAL ?? '—',
          status,
          motivoDevolucion: cert?.MOTIVO_RECHAZO ?? undefined,
          historialDevoluciones: (cert?.historial_devoluciones_informes ?? []).map((h) => ({
            id: h.ID_HISTORIAL_DEVOLUCION,
            fecha: h.FECHA_DEVOLUCION,
            motivo: h.MOTIVO,
            revisor: h.usuarios?.NOMBRE_COMPLETO ?? null,
          })),
          fileName: cert?.documentos?.NOMBRE ?? undefined,
          datosTecnicos: cal?.DATOS_TECNICOS_JSON ?? undefined,
          uploadDate: cert?.REVISADO_AT ?? cal?.CREATED_AT ?? undefined,
        };
      });
    }
  );

  // ==========================================================================
  // POST /api/v1/calibraciones/:idInstrumento/certificado (multipart)
  // Sube el PDF del técnico (que el worker sellará), registra documento/versión
  // y crea el certificado en estado PENDIENTE_REVISION.
  // ==========================================================================
  app.post(
    '/api/v1/calibraciones/:idInstrumento/certificado',
    {
      preHandler: [fastify.authenticate],
      schema: { params: idInstrumentoParamsSchema },
    },
    async (request) => {
      assertPermission(request, 'calibracion_e_informes', 'adjuntar_pdf');
      const idInstrumento = request.params.idInstrumento;
      const idUsuario = Number(request.user?.sub ?? 0);

      const data = await (request as any).file();
      if (!data) throw new AppError(400, 'Debe adjuntar el certificado en PDF');

      const buffer: Buffer = await data.toBuffer();
      if (data.mimetype !== 'application/pdf') {
        throw new AppError(415, 'El certificado debe ser un archivo PDF');
      }
      await validarArchivo(buffer, data.mimetype, data.filename, ['application/pdf']);

      const inicial = await cargarDetalleAsignado(
        fastify.prisma,
        idInstrumento,
        idUsuario
      );
      const certificadoInicial = inicial.detalle.calibraciones?.certificados;
      if (certificadoInicial?.ESTADO_REVISION === 'APROBADO') {
        throw new AppError(409, 'El certificado aprobado está bloqueado.');
      }

      const safeName = sanitizeFileName(data.filename || `certificado_${idInstrumento}.pdf`);
      const key = `certificados/${randomUUID()}_${safeName}`;
      await uploadBuffer(key, buffer, 'application/pdf', { originalName: safeName });

      const resultado = await fastify.prisma.$transaction(async (tx) => {
        await bloquearFlujoTecnicoOT(tx, inicial.ot);
        const { detalle: detalleRecepcion, ot } = await cargarDetalleAsignado(tx, idInstrumento, idUsuario);
        if (ot?.ID_ORDEN_TRABAJO !== inicial.ot?.ID_ORDEN_TRABAJO) {
          throw new AppError(409, 'La orden del instrumento cambió durante la carga.');
        }
        const recepcion = detalleRecepcion.recepciones_equipo;
        const certExistente = detalleRecepcion.calibraciones?.certificados;
        if (certExistente?.ESTADO_REVISION !== certificadoInicial?.ESTADO_REVISION ||
            certExistente?.documentos.RUTA_URL !== certificadoInicial?.documentos.RUTA_URL) {
          throw new AppError(409, 'El certificado cambió durante la carga. Vuelva a abrir el instrumento.');
        }
        const calibracion = await tx.calibraciones.upsert({
          where: { ID_INSTRUMENTO_FK: idInstrumento },
          update: { ID_TECNICO_FK: idUsuario },
          create: { ID_INSTRUMENTO_FK: idInstrumento, ID_TECNICO_FK: idUsuario, DATOS_TECNICOS_JSON: {} },
        });

        let idCertificado: number;

        if (certExistente) {
          await tx.documentos.update({
            where: { ID_DOCUMENTO: certExistente.ID_DOCUMENTO_FK },
            data: {
              RUTA_URL: key,
              MIME_TYPE: 'application/pdf',
              PROVEEDOR: 'AWS_S3',
              ID_COTIZACION_FK: null,
              ID_ORDEN_TRABAJO_FK: null,
              ID_RECEPCION_FK: null,
              ID_PLANTILLA_FK: null,
              ordenPagoId: null,
            },
          });
          const last = await tx.version_documentos.findFirst({
            where: { ID_DOCUMENTO_FK: certExistente.ID_DOCUMENTO_FK },
            orderBy: { VERSION: 'desc' },
          });
          await tx.version_documentos.create({
            data: {
              ID_DOCUMENTO_FK: certExistente.ID_DOCUMENTO_FK,
              VERSION: (last?.VERSION ?? 0) + 1,
              RUTA_URL: key,
              usuario_fk: idUsuario,
              content_json: { pdf: key },
            },
          });
          await tx.certificados.update({
            where: { ID_CERTIFICADO: certExistente.ID_CERTIFICADO },
            data: {
              ESTADO_REVISION: 'PENDIENTE_REVISION',
              MOTIVO_RECHAZO: null,
              ID_REVISOR_FK: null,
              REVISADO_AT: null,
              ID_PLANTILLA_SELLO_FK: null,
            },
          });
          idCertificado = certExistente.ID_CERTIFICADO;
        } else {
          const documento = await tx.documentos.create({
            data: {
              NOMBRE: safeName,
              RUTA_URL: key,
              PROVEEDOR: 'AWS_S3',
              MIME_TYPE: 'application/pdf',
            },
          });
          await tx.version_documentos.create({
            data: {
              ID_DOCUMENTO_FK: documento.ID_DOCUMENTO,
              VERSION: 1,
              RUTA_URL: key,
              usuario_fk: idUsuario,
              content_json: { pdf: key },
            },
          });
          const codigo = `CERT-${ot?.CODIGO_OT ?? 'SIN-OT'}-${detalleRecepcion.ITEM ?? idInstrumento}`;
          const nuevoCert = await tx.certificados.create({
            data: {
              CODIGO_CERTIFICADO: codigo,
              ID_CALIBRACION_FK: calibracion.ID_CALIBRACION,
              ID_DOCUMENTO_FK: documento.ID_DOCUMENTO,
              ESTADO_REVISION: 'PENDIENTE_REVISION',
            },
          });
          idCertificado = nuevoCert.ID_CERTIFICADO;
        }

        // La transición de estado se evalúa en la MISMA transacción que mutó
        // la calibración/certificado para evitar desincronizaciones.
        if (ot) await evaluarTransicionesOT(tx, ot.ID_ORDEN_TRABAJO);

        await registrarBitacora(tx, {
          action: 'UPLOAD_CERTIFICADO',
          tableName: 'calibraciones',
          recordId: calibracion.ID_CALIBRACION,
          userId: idUsuario,
          ip: request.ip,
          details: {
            idInstrumento,
            idCertificado,
            codigoOT: ot?.CODIGO_OT ?? null,
          },
        });
        return { idCalibracion: calibracion.ID_CALIBRACION, idCertificado, rutaUrl: key };
      }).catch(async (error) => {
        if (error instanceof AppError) {
          await deleteObject(key).catch((err) => request.log.warn({ err, key }, 'No se pudo limpiar el PDF descartado'));
        }
        throw error;
      });

      return {
        ok: true as const,
        data: resultado,
      };
    }
  );
}
