import { S3Client,HeadBucketCommand,CreateBucketCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { requiredEnv } from './env.js';

const minioEndpoint = process.env.MINIO_ENDPOINT || 'http://minio-storage:9000';
const minioAccessKey = requiredEnv('MINIO_ACCESS_KEY');
const minioSecretKey = requiredEnv('MINIO_SECRET_KEY');
const minioRegion = process.env.MINIO_REGION || 'us-east-1';

// 1. CLIENTE INTERNO (Workers/Backend -> MinIO dentro de la red de Docker)
export const s3Client = new S3Client({
  endpoint: minioEndpoint,
  region: minioRegion,
  credentials: {
    accessKeyId: minioAccessKey,
    secretAccessKey: minioSecretKey,
  },
  forcePathStyle: true,
});

// 2. CLIENTE PÚBLICO (Exclusivo para presigned URLs de descarga hacia el navegador)
export const s3ClientPublic = new S3Client({
  endpoint: process.env.MINIO_PUBLIC_ENDPOINT || minioEndpoint,
  region: minioRegion,
  credentials: {
    accessKeyId: minioAccessKey,
    secretAccessKey: minioSecretKey,
  },
  forcePathStyle: true, // ✅ Obligatorio en MinIO para rutas tipo /bucket/archivo
});

async function asegurarBucketExiste(s3ClientParam: S3Client = s3Client, bucketName:string = "documentos-metrologia") {
  try {
    await s3ClientParam.send(new HeadBucketCommand({ Bucket: bucketName }));
  } catch (error: any) {
    const status = error?.$metadata?.httpStatusCode;
    const nombre = error?.name;
    const code = error?.Code;
    if (status === 404 || nombre === "NotFound" || nombre === "NoSuchBucket" || code === "NoSuchBucket") {
      console.log(`El bucket ${bucketName} no existe. Creándolo automáticamente...`);
      await s3ClientParam.send(new CreateBucketCommand({ Bucket: bucketName }));
      console.log("¡Bucket creado con éxito!");
    } else {
      throw error;
    }
  }
}
export { asegurarBucketExiste };
export const BUCKET_NAME = requiredEnv('MINIO_BUCKET_NAME');

export async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
