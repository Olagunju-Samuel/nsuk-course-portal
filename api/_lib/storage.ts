import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function s3() {
  const bucket = process.env.S3_BUCKET;
  const region = process.env.S3_REGION;
  if (!bucket || !region) throw new Error("Object storage is not configured");
  const credentials = process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
    ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
    : undefined;
  return { bucket, client: new S3Client({ region, credentials, endpoint: process.env.S3_ENDPOINT || undefined, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true" }) };
}

export async function putPdf(key: string, body: Buffer, contentType = "application/pdf") {
  const { bucket, client } = s3();
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: "AES256" }));
}

export async function signedPdfUrl(key: string, expiresIn = 300) {
  const { bucket, client } = s3();
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentType: "application/pdf" }), { expiresIn });
}

export async function deletePdf(key: string) {
  const { bucket, client } = s3();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
