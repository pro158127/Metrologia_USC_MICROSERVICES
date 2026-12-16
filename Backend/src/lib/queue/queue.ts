// lib/queue/queue.ts
import { Queue } from 'bullmq';
import { Redis as IORedis } from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

export const SNAPSHOT_QUEUE = 'snapshot-queue';
export const SNAPSHOT_TTL_SECONDS = 24 * 60 * 60; // 1 día de cache del snapshot

export const STAMP_PDF_QUEUE = 'stamp-pdf-queue';
export const TEMPLATE_CACHE_TTL_SECONDS = 24 * 60 * 60; // 1 día de cache de plantillas base
export const STAMP_JOB_PREFIX = 'stamp:job:';

export const CERTIFICATE_PDF_QUEUE = 'certificate-pdf-queue';

export const REPORTES_QUEUE = 'reportes-queue';

export const TARIFAS_QUEUE = 'tarifas-queue';

export const CRON_QUEUE = 'cron-queue';

export const  GENERATION_EXCEL='generation-excel-queue';
export const EMAIL_QUEUE_NAME = 'email_queue_jobs';

let emailQueue: Queue | null = null;
let connection: IORedis | null = null;
let snapshotQueue: Queue | null = null;
let stampPdfQueue: Queue | null = null;
let tarifasQueue: Queue | null = null;
let generationExcelQueue: Queue | null = null;
let certificatePdfQueue: Queue | null = null;
let reportesQueue: Queue | null = null;
let importQueue: Queue | null = null;
let cronQueue: Queue | null = null;

/**
 * Conexión Redis compartida (singleton) para colas y worker.
 */
export function getRedisConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(REDIS_URL, {
      maxRetriesPerRequest: null,
    });
  }
  return connection;
}

/**
 * Cola de snapshots (singleton) para enqueue desde rutas.
 */
export function getSnapshotQueue(): Queue {
  if (!snapshotQueue) {
    snapshotQueue = new Queue(SNAPSHOT_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 },
      },
    });
  }
  return snapshotQueue;
}

export interface SnapshotJobData {
  versionId: number;
  rutaUrl: string;
  fileName?: string;
}

export interface StampPdfJobData {
  selloId: number;
  tempInputKey: string;
  outputDocumentName: string;
  usuarioId: number;
}

export function getStampPdfQueue(): Queue {
  if (!stampPdfQueue) {
    stampPdfQueue = new Queue(STAMP_PDF_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 },
      },
    });
  }
  return stampPdfQueue;
}

export interface CertificateComposeJobData {
  tipo: 'compose';
  templatePdfKeyOrUrl: string;
  documentPdfKeyOrUrl: string;
  documentArea: { x: number; y: number; width: number; height: number };
  watermarkAreas: Array<{
    id: string;
    box: { x: number; y: number; width: number; height: number };
    opacity: number;
  }>;
  pageRange?: { start: number; end: number };
  outputName?: string;
  usuarioId?: number;
  tipo_entry?: 'test' | 'prod';
}

export interface CertificateReviewJobData {
  tipo: 'certificado';
  certificadoId: number;
  selloId?: number;
  revision?: string;
  usuarioId?: number;
  tipo_entry?: 'test' | 'prod';
}

export type CertificatePdfJobData = CertificateComposeJobData | CertificateReviewJobData;

export function getCertificatePdfQueue(): Queue {
  if (!certificatePdfQueue) {
    certificatePdfQueue = new Queue(CERTIFICATE_PDF_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 * 7 },
      },
    });
  }
  return certificatePdfQueue;
}

export type ReportesJobData = {
  tipo?: 'consolidado';
  formato: 'pdf' | 'excel';
  usuarioId: number;
  snapshotKey?: string;
  filtros: {
    fechaInicio?: string;
    fechaFin?: string;
    tipoServicio?: string;
    cliente?: string;
    tecnico?: string;
  };
} | {
  tipo: 'trazabilidad_factura';
  numeroFactura: string;
  usuarioId: number;
  snapshotKey?: string;
};

export function getReportesQueue(): Queue {
  if (!reportesQueue) {
    reportesQueue = new Queue<ReportesJobData>(REPORTES_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 * 7 },
      },
    });
  }
  return reportesQueue;
}

export interface TarifasJobData {
  versionId: number;
  rutaUrl: string;
  fileName?: string;
  mapeoConfig: object;
  /** IP de origen recuperada en la acción de servidor; opcional en jobs antiguos. */
  clientIp?: string;
}

export function getTarifasQueue(): Queue {
  if (!tarifasQueue) {
    tarifasQueue = new Queue(TARIFAS_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 },
      },
    });
  }
  return tarifasQueue;
}

export interface GenerationExcelJobData {
  tipo:number;
  id_registro?: number;
  codigo_actual?: string;
  tipo_entry: 'test' | 'prod';
  id_job?: string;
  action?:string;
  id_usuario?: number;
  id_cotizacion?: number;
  force_regenerate?: boolean;
}


export function getGenerationExcelQueue(): Queue {
  if (!generationExcelQueue) {
    generationExcelQueue = new Queue(GENERATION_EXCEL, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 },
      },
    });
  }
  return generationExcelQueue;
}

export  interface payload_emails{
to:string,
subject:string,
html:string,
attachemnet:string[]
}

export type EmailTemplateType = 
  | 'crear_cotizacion' 
  | 'actualizar_cotizacion' 
  | 'enviar_orden_trabajo'
  | 'bienvenida_cliente'
  | 'aproved'
  | 'crear_ot'
  | 'actualizacion_ordenes'
  | 'envia_certifiados'
  | 'envia_factura'
  | 'crear_usuario'
  | 'restablecer_contrasena'
  | 'codigo_recuperacion'
  | 'cambio_contrasena'
  | 'pago_registrado'
  | 'rechazo_no_calibrable';

// 2. Interfaz estricta para el trabajo de BullMQ
export interface EmailJobData {
  to: string | string[];           // Correo(s) de destino
  subject: string;                 // Asunto del correo
  template_type: EmailTemplateType;// Tipo de HTML a renderizar
  context_data: Record<string, any>; // Variables para inyectar en el HTML (ej: { nombre: "Juan", total: 1500 })
  minio_links?: string[];          // Nombre heredado: keys S3-compatible adjuntas al correo.
  id_registro?: number;            // Para trazabilidad en tu BD
  tipo_entry?: 'test' | 'prod';    // Útil si quieres omitir envíos reales en dev
  notificar_usuario_id?: number | null;
  id_envio_correo?: number;
  id_cotizacion?: number;
  modulo_origen?: string;
  tabla_origen?: string;
  expira_en?: number;
  codigo_verificacion?: { namespace: string; entidad: string };
  version_credencial?: number;
}
export interface ImportarOTEPayload {
  s3KeyTemp: string;        // La ruta temporal del archivo subido por el cliente
  mappingConfig: any;       // El JSON con la configuración de celdas
  id_cotizacion?: number;   // Opcional: Define si es flujo normal o anormal
  idUsuario: number;
  id_job: string;           // ID de la tabla Quote para hacer polling
  tipoFlujo?: 'estandar' | 'inverso';
  clientIp?: string;
}

// 3. Singleton para la cola de correos
export function getEmailQueue(): Queue {
  if (!emailQueue) {
    emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
      connection: new IORedis(REDIS_URL, {
        maxRetriesPerRequest: 1, connectTimeout: 5000, commandTimeout: 5000,
      }),
      defaultJobOptions: {
        attempts: 3, // Reintenta 3 veces si Nodemailer o Outlook fallan
        backoff: { 
          type: 'exponential', 
          delay: 2000 // Espera 2s, luego 4s, luego 8s...
        },
        removeOnComplete: { age: 60 * 60 * 24 }, // Limpia jobs exitosos en 24h
        removeOnFail: { age: 60 * 60 * 24 * 7 }, // Guarda fallos por 7 días para auditoría
      },
    });
  }
  return emailQueue;
}
export const IMPORTAR_QUEUE="prefix_imOT"
export function getimportOT(): Queue {
  if (!importQueue) {
    importQueue = new Queue<ImportarOTEPayload>(IMPORTAR_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3, // Reintenta 3 veces si Nodemailer o Outlook fallan
        backoff: { 
          type: 'exponential', 
          delay: 2000 // Espera 2s, luego 4s, luego 8s...
        },
        removeOnComplete: { age: 60 * 60 * 24 }, // Limpia jobs exitosos en 24h
        removeOnFail: { age: 60 * 60 * 24 * 7 }, // Guarda fallos por 7 días para auditoría
      },
    });
  }
  return importQueue;
}

export interface CronJobData {
  tarea: string;
}

/** Convierte una frecuencia de respaldo (enum) en un patrón cron de BullMQ. */
export function patronCronRespaldo(frecuencia: string, expresionCron?: string | null): string | null {
  switch (frecuencia) {
    case 'DIARIA':
      return '0 2 * * *';
    case 'SEMANAL':
      return '0 2 * * 0';
    case 'PROGRAMADA_CRON':
      return expresionCron || null;
    default:
      return null; // UNA_VEZ
  }
}

/**
 * Cola de tareas programadas (cron). El worker `cron.worker.ts` registra aquí
 * los jobs repetibles (p. ej. el barrido diario de cotizaciones vencidas).
 */
export function getCronQueue(): Queue {
  if (!cronQueue) {
    cronQueue = new Queue<CronJobData>(CRON_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 15_000 },
        removeOnComplete: { age: 60 * 60 * 24 },
        removeOnFail: { age: 60 * 60 * 24 * 7 },
      },
    });
  }
  return cronQueue;
}

