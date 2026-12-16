import { S3Client,HeadBucketCommand,CreateBucketCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { requiredEnv } from './env.js';

const objectStorageEndpoint = process.env.OBJECT_STORAGE_ENDPOINT || 'http://seaweedfs:8333';
const objectStorageAccessKey = requiredEnv('OBJECT_STORAGE_ACCESS_KEY');
const objectStorageSecretKey = requiredEnv('OBJECT_STORAGE_SECRET_KEY');
const objectStorageRegion = process.env.OBJECT_STORAGE_REGION || 'us-east-1';

// 1. Cliente interno (workers/backend -> almacenamiento S3 dentro de Docker).
export const s3Client = new S3Client({
  endpoint: objectStorageEndpoint,
  region: objectStorageRegion,
  credentials: {
    accessKeyId: objectStorageAccessKey,
    secretAccessKey: objectStorageSecretKey,
  },
  forcePathStyle: true,
});

// 2. Cliente público, usado solo para enlaces firmados de descarga.
export const s3ClientPublic = new S3Client({
  endpoint: process.env.OBJECT_STORAGE_PUBLIC_ENDPOINT || objectStorageEndpoint,
  region: objectStorageRegion,
  credentials: {
    accessKeyId: objectStorageAccessKey,
    secretAccessKey: objectStorageSecretKey,
  },
  forcePathStyle: true,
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
export const BUCKET_NAME = requiredEnv('OBJECT_STORAGE_BUCKET_NAME');

export async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
