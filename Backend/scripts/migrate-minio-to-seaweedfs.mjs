import dotenv from 'dotenv';
import {
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const envFile = process.env.MINIO_MIGRATION_ENV_FILE;
if (envFile) dotenv.config({ path: envFile, override: false, quiet: true });

const apply = process.argv.includes('--apply');
const overwrite = process.argv.includes('--overwrite');
if (overwrite && !apply) throw new Error('--overwrite requiere --apply.');

const required = (name, value) => {
  if (!value) throw new Error(`Falta configurar ${name}.`);
  return value;
};

const sourceEndpoint = required('MINIO_MIGRATION_ENDPOINT', process.env.MINIO_MIGRATION_ENDPOINT);
const sourceAccessKey = required(
  'MINIO_MIGRATION_ACCESS_KEY o MINIO_ROOT_USER',
  process.env.MINIO_MIGRATION_ACCESS_KEY || process.env.MINIO_ROOT_USER || process.env.MINIO_ACCESS_KEY,
);
const sourceSecretKey = required(
  'MINIO_MIGRATION_SECRET_KEY o MINIO_ROOT_PASSWORD',
  process.env.MINIO_MIGRATION_SECRET_KEY || process.env.MINIO_ROOT_PASSWORD || process.env.MINIO_SECRET_KEY,
);
const destinationEndpoint = required('OBJECT_STORAGE_ENDPOINT', process.env.OBJECT_STORAGE_ENDPOINT);
const destinationAccessKey = required(
  'OBJECT_STORAGE_MIGRATION_ACCESS_KEY, OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY o OBJECT_STORAGE_ACCESS_KEY',
  process.env.OBJECT_STORAGE_MIGRATION_ACCESS_KEY
    || process.env.OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY
    || process.env.OBJECT_STORAGE_ACCESS_KEY,
);
const destinationSecretKey = required(
  'OBJECT_STORAGE_MIGRATION_SECRET_KEY, OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY o OBJECT_STORAGE_SECRET_KEY',
  process.env.OBJECT_STORAGE_MIGRATION_SECRET_KEY
    || process.env.OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY
    || process.env.OBJECT_STORAGE_SECRET_KEY,
);

const region = process.env.OBJECT_STORAGE_REGION || process.env.MINIO_REGION || 'us-east-1';
const source = new S3Client({
  endpoint: sourceEndpoint,
  region: process.env.MINIO_REGION || region,
  forcePathStyle: true,
  credentials: { accessKeyId: sourceAccessKey, secretAccessKey: sourceSecretKey },
});
const destination = new S3Client({
  endpoint: destinationEndpoint,
  region,
  forcePathStyle: true,
  credentials: { accessKeyId: destinationAccessKey, secretAccessKey: destinationSecretKey },
});

const mappings = [
  [process.env.MINIO_BUCKET_NAME || 'documentos-metrologia', process.env.OBJECT_STORAGE_BUCKET_NAME || 'documentos-metrologia'],
  [process.env.MINIO_BUCKET_BACKUP || 'backups-postgres', process.env.OBJECT_STORAGE_BUCKET_BACKUP_DB || 'backups-postgres'],
  [process.env.MINIO_BUCKET_BACKUP_MINIO || 'backups-minio', process.env.OBJECT_STORAGE_BUCKET_BACKUP_FILES || 'backups-archivos'],
];

async function listAll(client, bucket) {
  const objects = new Map();
  let ContinuationToken;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
    for (const object of page.Contents ?? []) {
      if (object.Key) objects.set(object.Key, { size: object.Size ?? 0, etag: object.ETag ?? '' });
    }
    ContinuationToken = page.NextContinuationToken;
  } while (ContinuationToken);
  return objects;
}

async function main() {
  let totals = { planned: 0, copied: 0, identical: 0, conflicts: 0, bytes: 0 };
  for (const [sourceBucket, destinationBucket] of mappings) {
    await Promise.all([
      source.send(new HeadBucketCommand({ Bucket: sourceBucket })),
      destination.send(new HeadBucketCommand({ Bucket: destinationBucket })),
    ]);
    const [sourceObjects, destinationObjects] = await Promise.all([
      listAll(source, sourceBucket),
      listAll(destination, destinationBucket),
    ]);
    let planned = 0, copied = 0, identical = 0, conflicts = 0, bytes = 0;

    for (const [key, sourceObject] of sourceObjects) {
      const existing = destinationObjects.get(key);
      if (existing) {
        if (existing.size === sourceObject.size && existing.etag === sourceObject.etag) {
          identical++;
          continue;
        }
        conflicts++;
        if (!overwrite) continue;
      }
      planned++;
      bytes += sourceObject.size;
      if (!apply) continue;

      const object = await source.send(new GetObjectCommand({ Bucket: sourceBucket, Key: key }));
      if (!object.Body) throw new Error(`El origen devolvió un objeto vacío en el bucket ${sourceBucket}.`);
      await destination.send(new PutObjectCommand({
        Bucket: destinationBucket,
        Key: key,
        Body: object.Body,
        ContentLength: object.ContentLength,
        ContentType: object.ContentType,
        CacheControl: object.CacheControl,
        ContentDisposition: object.ContentDisposition,
        ContentEncoding: object.ContentEncoding,
        ContentLanguage: object.ContentLanguage,
        Expires: object.Expires,
        Metadata: object.Metadata,
      }));
      copied++;
    }

    Object.assign(totals, {
      planned: totals.planned + planned,
      copied: totals.copied + copied,
      identical: totals.identical + identical,
      conflicts: totals.conflicts + conflicts,
      bytes: totals.bytes + bytes,
    });
    console.log(`${sourceBucket} -> ${destinationBucket}: origen=${sourceObjects.size}, nuevos=${planned}, copiados=${copied}, iguales=${identical}, conflictos=${conflicts}, bytes=${bytes}`);
  }

  console.log(`${apply ? 'Aplicado' : 'Simulación'}: ${JSON.stringify(totals)}`);
  if (totals.conflicts > 0 && !overwrite) process.exitCode = 2;
}

main().catch((error) => {
  const code = error?.name || 'MigrationError';
  const status = error?.$metadata?.httpStatusCode;
  console.error(`Migración detenida (${code}${status ? `, HTTP ${status}` : ''}). No se eliminó ningún objeto del origen.`);
  process.exitCode = 1;
}).finally(() => {
  source.destroy();
  destination.destroy();
});
