import 'dotenv/config';
import { diasVigenciaCotizacion, inicioVigenciaCotizacion, fechaVencimientoCotizacion } from '../services/vigencia-cotizacion.service.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { Worker, Job, UnrecoverableError } from 'bullmq';
import { PrismaClient, Estados } from '@prisma/client';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getRedisConnection, getCronQueue, CronJobData, patronCronRespaldo } from '../lib/queue/queue.js';
import { asegurarBucketExiste, s3Client } from '../lib/s3Client.js';
import { registrarBitacora } from '../services/bitacora.service.js';
import { cerrarWorkersAlDetener } from '../lib/queue/worker-shutdown.js';
import { ejecutarRespaldoProgramado } from '../services/respaldo-programado.service.js';
import {
  resolverUsuarioCreadorCotizacion,
  notificarUsuario,
} from '../services/notificacion.service.js';

const prisma = new PrismaClient();
const execFileAsync = promisify(execFile);
const gzipAsync = promisify(gzip);

const BUCKET_BACKUP = process.env.OBJECT_STORAGE_BUCKET_BACKUP_DB || 'backups-postgres';
const BUCKET_DOCUMENTS = process.env.OBJECT_STORAGE_BUCKET_NAME || 'documentos-metrologia';
const BUCKET_DOCUMENTS_BACKUP = process.env.OBJECT_STORAGE_BUCKET_BACKUP_FILES || 'backups-archivos';

// Marcador para distinguir rechazos automáticos (vencimiento) de los manuales.
const AUTO_RECHAZO_MARCADOR = 'Vencimiento automático';

/**
 * Lee un parámetro numérico desde parametros_sistema (CLAVE -> CODIGO_SCRIPT).
 */
async function leerParametroNumero(clave: string, porDefecto: number): Promise<number> {
  const p = await prisma.parametros_sistema.findUnique({ where: { CLAVE: clave } });
  const valor = Number(p?.CODIGO_SCRIPT ?? porDefecto);
  return Number.isFinite(valor) && valor >= 0 ? valor : porDefecto;
}

/**
 * Barrido de cotizaciones:
 *  - ENVIADA -> RECHAZADA (motivo automático) si pasó DIAS_RECHAZAR_COTIZACION.
 *  - RECHAZADA (auto) -> EN_SEGUIMIENTO si pasó DIAS_SEGUIMIENTO_COTIZACION.
 * Los días se leen de parametros_sistema en cada ejecución.
 */
async function procesarCotizacionesVencidas(): Promise<{ rechazadas: number; seguimiento: number }> {
  const diasRechazo = await diasVigenciaCotizacion(prisma);
  const diasSeguimiento = await leerParametroNumero('DIAS_SEGUIMIENTO_COTIZACION', 30);
  const ahora = new Date();
  const limiteSeguimiento = new Date(ahora.getTime() - diasSeguimiento * 24 * 60 * 60 * 1000);

  let rechazadas = 0;
  let seguimiento = 0;
  let fallas = 0;

  // 1) ENVIADA -> RECHAZADA
  const enviadas = await prisma.cotizaciones.findMany({
    where: { ESTADO: Estados.ENVIADA },
    select: { ID_COTIZACION: true, CODIGO_COTIZACION: true, CREATED_AT: true, UPDATED_AT: true },
  });

  for (const cotizacion of enviadas) {
    const fechaEnvio = await inicioVigenciaCotizacion(prisma, { ...cotizacion, ESTADO: 'ENVIADA' });
    if (fechaVencimientoCotizacion(fechaEnvio, diasRechazo) > ahora) continue;

    try {
      const cambio = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "ID_COTIZACION" FROM cotizaciones WHERE "ID_COTIZACION" = ${cotizacion.ID_COTIZACION} FOR UPDATE`;
        const actual = await tx.cotizaciones.findUnique({ where: { ID_COTIZACION: cotizacion.ID_COTIZACION } });
        if (!actual || actual.ESTADO !== Estados.ENVIADA) return;
        if (fechaVencimientoCotizacion(await inicioVigenciaCotizacion(tx, actual), diasRechazo) > ahora) return;

        await tx.cotizaciones.update({
          where: { ID_COTIZACION: cotizacion.ID_COTIZACION },
          data: {
            ESTADO: Estados.RECHAZADA,
            MOTIVO_RECHAZO: `${AUTO_RECHAZO_MARCADOR}: sin aprobación en ${diasRechazo} días.`,
          },
        });

        await tx.historial_estado_cotizacion.create({
          data: {
            ID_COTIZACION_FK: cotizacion.ID_COTIZACION,
            ESTADO_ANTERIOR: Estados.ENVIADA,
            ESTADO_NUEVO: Estados.RECHAZADA,
            ID_USUARIO_FK: null,
            MOTIVO: `${AUTO_RECHAZO_MARCADOR}: sin aprobación en ${diasRechazo} días.`,
          },
        });

        await registrarBitacora(tx, {
          action: 'RECHAZO_AUTOMATICO',
          tableName: 'cotizaciones',
          recordId: cotizacion.ID_COTIZACION,
          userId: null,
          ip: '0.0.0.0',
          details: { codigo: cotizacion.CODIGO_COTIZACION, sistema: true, origen: 'cron_vencimiento_cotizacion' },
        });

        const creador = await resolverUsuarioCreadorCotizacion(tx, cotizacion.ID_COTIZACION);
        await notificarUsuario(tx, {
          idUsuario: creador,
          mensaje: `La cotización ${cotizacion.CODIGO_COTIZACION} fue rechazada automáticamente por superar ${diasRechazo} días sin aprobación.`,
          modulo: 'COTIZACIONES',
          nivelPrioridad: 'NORMAL',
        });
        return true;
      });
      if (cambio) rechazadas += 1;
    } catch (error) {
      fallas += 1;
      console.error(`[cron] Error rechazando cotización ${cotizacion.CODIGO_COTIZACION}:`, error);
    }
  }

  // 2) RECHAZADA (auto) -> EN_SEGUIMIENTO
  const rechazadasAuto = await prisma.cotizaciones.findMany({
    where: { ESTADO: Estados.RECHAZADA, MOTIVO_RECHAZO: { startsWith: AUTO_RECHAZO_MARCADOR } },
    select: { ID_COTIZACION: true, CODIGO_COTIZACION: true },
  });

  for (const cotizacion of rechazadasAuto) {
    const historialRechazo = await prisma.historial_estado_cotizacion.findFirst({
      where: { ID_COTIZACION_FK: cotizacion.ID_COTIZACION, ESTADO_NUEVO: Estados.RECHAZADA },
      orderBy: { CREATED_AT: 'desc' },
    });
    const fechaRechazo = historialRechazo?.CREATED_AT;
    if (!fechaRechazo || fechaRechazo.getTime() > limiteSeguimiento.getTime()) continue;

    try {
      const cambio = await prisma.$transaction(async (tx) => {
        const actualizadas = await tx.cotizaciones.updateMany({
          where: {
            ID_COTIZACION: cotizacion.ID_COTIZACION,
            ESTADO: Estados.RECHAZADA,
            MOTIVO_RECHAZO: { startsWith: AUTO_RECHAZO_MARCADOR },
            historial_estado_cotizacion: {
              none: { ESTADO_NUEVO: Estados.RECHAZADA, CREATED_AT: { gt: limiteSeguimiento } },
            },
          },
          data: { ESTADO: Estados.EN_SEGUIMIENTO },
        });
        if (!actualizadas.count) return false;

        await tx.historial_estado_cotizacion.create({
          data: {
            ID_COTIZACION_FK: cotizacion.ID_COTIZACION,
            ESTADO_ANTERIOR: Estados.RECHAZADA,
            ESTADO_NUEVO: Estados.EN_SEGUIMIENTO,
            ID_USUARIO_FK: null,
            MOTIVO: `Transición automática a seguimiento tras ${diasSeguimiento} días del rechazo.`,
          },
        });

        await registrarBitacora(tx, {
          action: 'SEGUIMIENTO_AUTOMATICO',
          tableName: 'cotizaciones',
          recordId: cotizacion.ID_COTIZACION,
          userId: null,
          ip: '0.0.0.0',
          details: { codigo: cotizacion.CODIGO_COTIZACION, sistema: true, origen: 'cron_vencimiento_cotizacion' },
        });
        return true;
      });
      if (cambio) seguimiento += 1;
    } catch (error) {
      fallas += 1;
      console.error(`[cron] Error moviendo a seguimiento ${cotizacion.CODIGO_COTIZACION}:`, error);
    }
  }

  if (fallas) throw new Error(`El barrido de cotizaciones dejó ${fallas} operaciones con error.`);
  return { rechazadas, seguimiento };
}

/**
 * Marca como VENCIDA el pago de toda OT cuya FECHA_LIMITE_FACTURACION ya pasó
 * y aún no está PAGADA ni VENCIDA.
 */
async function procesarPagosVencidos(): Promise<number> {
  const ahora = new Date();
  const ots = await prisma.ordenes_trabajo.findMany({
    where: { FECHA_LIMITE_FACTURACION: { lt: ahora } },
    select: {
      ID_ORDEN_TRABAJO: true,
      CODIGO_OT: true,
      estado_pago: true,
      FECHA_LIMITE_FACTURACION: true,
      ID_COTIZACION_FK: true,
    },
  });

  let actualizadas = 0;
  let fallas = 0;
  for (const ot of ots) {
    if (ot.estado_pago === 'PAGADO' || ot.estado_pago === 'VENCIDA') continue;

    try {
      const cambio = await prisma.$transaction(async (tx) => {
        const resultado = await tx.ordenes_trabajo.updateMany({
          where: {
            ID_ORDEN_TRABAJO: ot.ID_ORDEN_TRABAJO,
            FECHA_LIMITE_FACTURACION: { lt: ahora },
            OR: [{ estado_pago: null }, { estado_pago: { notIn: ['PAGADO', 'VENCIDA'] } }],
          },
          data: { estado_pago: 'VENCIDA' },
        });
        if (!resultado.count) return false;
        await registrarBitacora(tx, {
          action: 'MARCAR_PAGO_VENCIDO',
          tableName: 'ordenes_trabajo',
          recordId: ot.ID_ORDEN_TRABAJO,
          userId: null,
          ip: '0.0.0.0',
          details: { codigoOT: ot.CODIGO_OT, fechaLimite: ot.FECHA_LIMITE_FACTURACION, sistema: true },
        });

        // Trazabilidad comercial del pago vencido (Seguimiento Comercial).
        if (ot.ID_COTIZACION_FK) {
          await tx.seguimientos_comerciales.create({
            data: {
              ID_COTIZACION_FK: ot.ID_COTIZACION_FK,
              TIPO: 'RECHAZO',
              DESCRIPCION: `Pago vencido — OT ${ot.CODIGO_OT}`,
              RESULTADO: 'VENCIDA',
              ID_USUARIO_FK: null,
              ORIGEN: 'SISTEMA',
            },
          });
        }
        return true;
      });
      if (cambio) {
        actualizadas += 1;
        console.log(`[cron] Pago vencido: OT ${ot.CODIGO_OT}`);
      }
    } catch (error) {
      fallas += 1;
      console.error(`[cron] Error marcando pago vencido OT ${ot.CODIGO_OT}:`, error);
    }
  }
  if (fallas) throw new Error(`El barrido de pagos dejó ${fallas} operaciones con error.`);
  return actualizadas;
}

/**
 * Ejecuta un respaldo de la base de datos con pg_dump y lo sube al almacenamiento S3.
 * Requiere pg_dump instalado en el contenedor (postgresql-client).
 */
async function ejecutarBackup(fechaTrabajo: number): Promise<{ key?: string; error?: string }> {
  const dbUrl = (process.env.DATABASE_URL_LOCAL || process.env.DATABASE_URL_AWS || '').split('?')[0];
  if (!dbUrl) return { error: 'Sin URL de base de datos configurada.' };

  const timestamp = new Date(fechaTrabajo).toISOString().replace(/[:.]/g, '-');
  const key = `backups/backup_${timestamp}.sql.gz`;

  try {
    await asegurarBucketExiste(s3Client, BUCKET_BACKUP);
    const { stdout } = await execFileAsync(
      'pg_dump',
      ['--no-owner', '--no-privileges', '--dbname', dbUrl],
      { maxBuffer: 512 * 1024 * 1024 }
    );
    const comprimido = await gzipAsync(Buffer.from(stdout));
    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_BACKUP,
        Key: key,
        Body: comprimido,
        ContentType: 'application/gzip',
      })
    );
    return { key };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Copia al bucket de respaldo los objetos nuevos o modificados en el origen.
 * No elimina objetos de destino que ya no estén en el bucket de documentos.
 */
async function ejecutarBackupArchivos(): Promise<{ error?: string }> {
  try {
    await asegurarBucketExiste(s3Client, BUCKET_DOCUMENTS_BACKUP);
    let ContinuationToken: string | undefined;
    do {
      const page = await s3Client.send(new ListObjectsV2Command({
        Bucket: BUCKET_DOCUMENTS,
        ContinuationToken,
      }));
      for (const object of page.Contents ?? []) {
        if (!object.Key) continue;
        let mustCopy = true;
        try {
          const target = await s3Client.send(new HeadObjectCommand({
            Bucket: BUCKET_DOCUMENTS_BACKUP,
            Key: object.Key,
          }));
          mustCopy = target.ETag !== object.ETag || target.ContentLength !== object.Size;
        } catch (error) {
          const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
          const name = (error as { name?: string }).name;
          if (status !== 404 && name !== 'NotFound' && name !== 'NoSuchKey') throw error;
        }
        if (!mustCopy) continue;
        const encodedKey = encodeURIComponent(object.Key).replace(/%2F/g, '/');
        await s3Client.send(new CopyObjectCommand({
          Bucket: BUCKET_DOCUMENTS_BACKUP,
          Key: object.Key,
          CopySource: `${BUCKET_DOCUMENTS}/${encodedKey}`,
          MetadataDirective: 'COPY',
        }));
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Borra los respaldos históricos de PostgreSQL más antiguos que N días. */
async function aplicarRetencion(dias: number): Promise<{ error?: string }> {
  if (!dias || dias <= 0) return {};
  try {
    const cutoff = Date.now() - dias * 24 * 60 * 60 * 1000;
    let ContinuationToken: string | undefined;
    do {
      const page = await s3Client.send(new ListObjectsV2Command({
        Bucket: BUCKET_BACKUP,
        Prefix: 'backups/',
        ContinuationToken,
      }));
      for (const object of page.Contents ?? []) {
        if (object.Key && object.LastModified && object.LastModified.getTime() < cutoff) {
          await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_BACKUP, Key: object.Key }));
        }
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const worker = new Worker<CronJobData>(
  'cron-queue',
  async (job: Job<CronJobData>) => {
    console.log(`[cron] Ejecutando tarea programada: ${job.data.tarea}`);
    switch (job.data.tarea) {
      case 'vencimiento-cotizaciones': {
        const r = await procesarCotizacionesVencidas();
        return { tarea: job.data.tarea, ...r };
      }
      case 'vencer-pagos': {
        const total = await procesarPagosVencidos();
        return { tarea: job.data.tarea, pagosVencidos: total };
      }
      case 'backup': {
        if (new Set([BUCKET_BACKUP, BUCKET_DOCUMENTS, BUCKET_DOCUMENTS_BACKUP]).size !== 3) {
          throw new UnrecoverableError('Use buckets distintos para documentos y para cada tipo de respaldo.');
        }
        const resultado = await ejecutarRespaldoProgramado(
          () => ejecutarBackup(job.timestamp),
          ejecutarBackupArchivos,
          async () => aplicarRetencion(await leerParametroNumero('RETENCION_BACKUPS', 30)),
        );
        return { tarea: job.data.tarea, ...resultado };
      }
      default:
        throw new UnrecoverableError('Tarea programada desconocida.');
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: 1,
  }
);

worker.on('completed', (job) => {
  console.log(`✅ [cron] Job ${job.id} completado:`, job.returnvalue);
});
worker.on('failed', (job, err) => {
  console.error('[cron] Falló un intento', {
    id: job?.id, tarea: job?.data.tarea, intento: job?.attemptsMade,
    maximo: job?.opts.attempts, error: err.message,
  });
});
worker.on('error', (err) => {
  console.error('🚨 [cron] Error crítico en el Worker:', err);
});
cerrarWorkersAlDetener([worker]);

// Schedulers repetibles (BullMQ). Los patrones de vencimiento son horarios; el
// de respaldo se deriva de FRECUENCIA_RESPALDO.
const HORA_PATTERN = '0 * * * *';

await getCronQueue().upsertJobScheduler(
  'vencimiento-cotizaciones',
  { pattern: HORA_PATTERN },
  { name: 'vencimiento-cotizaciones', data: { tarea: 'vencimiento-cotizaciones' } }
);

await getCronQueue().upsertJobScheduler(
  'vencer-pagos',
  { pattern: HORA_PATTERN },
  { name: 'vencer-pagos', data: { tarea: 'vencer-pagos' } }
);

const frecuenciaRespaldo = await prisma.parametros_sistema.findUnique({
  where: { CLAVE: 'FRECUENCIA_RESPALDO' },
});
const patronRespaldo = patronCronRespaldo(
  frecuenciaRespaldo?.FRECUENCIA ?? 'UNA_VEZ',
  frecuenciaRespaldo?.EXPRESION_CRON
);
if (patronRespaldo) {
  await getCronQueue().upsertJobScheduler(
    'backup',
    { pattern: patronRespaldo },
    { name: 'backup', data: { tarea: 'backup' } }
  );
} else {
  await getCronQueue().removeJobScheduler('backup');
}

console.log(`🚀 [cron] Worker de tareas programadas escuchando (vencimientos: ${HORA_PATTERN}, respaldo: ${patronRespaldo ?? 'desactivado'})...`);
