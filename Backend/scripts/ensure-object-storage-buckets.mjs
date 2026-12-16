import {
  CreateBucketCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const buckets = [
  process.env.OBJECT_STORAGE_BUCKET_NAME || 'documentos-metrologia',
  process.env.OBJECT_STORAGE_BUCKET_BACKUP_DB || 'backups-postgres',
  process.env.OBJECT_STORAGE_BUCKET_BACKUP_FILES || 'backups-archivos',
];
const s3 = new S3Client({
  endpoint: process.env.OBJECT_STORAGE_ENDPOINT || 'http://seaweedfs:8333',
  region: process.env.OBJECT_STORAGE_REGION || 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY,
    secretAccessKey: process.env.OBJECT_STORAGE_SECRET_KEY,
  },
});

if (!process.env.OBJECT_STORAGE_ACCESS_KEY || !process.env.OBJECT_STORAGE_SECRET_KEY) {
  throw new Error('Faltan credenciales S3 para aprovisionar los buckets.');
}

async function ensureBuckets() {
  for (const Bucket of buckets) {
    try {
      await s3.send(new HeadBucketCommand({ Bucket }));
    } catch (error) {
      if (error?.$metadata?.httpStatusCode !== 404 && error?.name !== 'NotFound') {
        throw error;
      }
      await s3.send(new CreateBucketCommand({ Bucket }));
    }
  }
}

const deadline = Date.now() + 120_000;
let ready = false;
let lastError;
while (Date.now() < deadline) {
  try {
    await ensureBuckets();
    ready = true;
    break;
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 403) {
      await s3.destroy();
      throw new Error('SeaweedFS rechazó el aprovisionamiento de buckets; revise los permisos configurados.');
    }
    lastError = error;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}
await s3.destroy();

if (!ready) {
  throw new Error(`SeaweedFS no estuvo listo en 120 segundos (${lastError?.name || 'sin conexión'}).`);
}
console.log(`Buckets de la aplicación listos: ${buckets.join(', ')}`);
