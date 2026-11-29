import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { envSchema } from "@ipig/core";
import sharp from "sharp";
import { z } from "zod";

const storageEnv = envSchema
  .pick({
    S3_ENDPOINT: true,
    S3_ACCESS_KEY: true,
    S3_SECRET_KEY: true,
    S3_BUCKET: true,
  })
  .extend({
    S3_REGION: z.string().min(1).default("us-east-1"),
  });

const keySegment = z
  .string()
  .min(1)
  .regex(/^(?!\.{1,2}$)[^/\\]+$/);
const keySegments = z.array(keySegment).min(2);
const originalKeySegments = z.tuple([
  keySegment,
  keySegment,
  keySegment,
  z.literal("originals"),
  keySegment,
]);
const imageUpload = z.object({
  key: z.string().min(1),
  bytes: z.instanceof(Uint8Array),
  contentType: z.string().startsWith("image/"),
});

export type StoredObject = {
  key: string;
  contentType: string;
  size: number;
};

export type StoredImage = StoredObject & {
  width: number;
  height: number;
  thumbnail: StoredObject & { width: number; height: number };
};

export function objectKey(brandId: string, entity: string, id: string, name: string) {
  return originalKeySegments.parse([brandId, entity, id, "originals", name]).join("/");
}

export function thumbnailKey(key: string) {
  const [brandId, entity, id, , name] = originalKeySegments.parse(key.split("/"));
  return [brandId, entity, id, "thumbnails", `${name}.webp`].join("/");
}

export function createStorage(brandId: string, environment: NodeJS.ProcessEnv = process.env) {
  const expectedBrandId = keySegment.parse(brandId);
  const env = storageEnv.parse(environment);
  const bucket = env.S3_BUCKET;
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY,
    },
  });

  function assertBrandKey(key: string) {
    const [keyBrandId] = keySegments.parse(key.split("/"));
    if (keyBrandId !== expectedBrandId) {
      throw new Error("Storage key is outside the brand prefix");
    }
  }

  async function put(key: string, bytes: Uint8Array, contentType: string): Promise<StoredObject> {
    assertBrandKey(key);
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
    return { key, contentType, size: bytes.byteLength };
  }

  // Each upload must use fresh keys so a failed write can be rolled back safely.
  async function putImage(input: z.input<typeof imageUpload>): Promise<StoredImage> {
    const { key, bytes, contentType } = imageUpload.parse(input);
    assertBrandKey(key);
    const previewKey = thumbnailKey(key);
    const image = sharp(bytes);
    const { width, height } = await image.metadata();
    if (!width || !height) throw new Error("Image dimensions are missing");

    const thumbnail = await image
      .rotate()
      .resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true })
      .webp()
      .toBuffer({ resolveWithObject: true });

    try {
      const storedThumbnail = await put(previewKey, thumbnail.data, "image/webp");
      const original = await put(key, bytes, contentType);
      return {
        ...original,
        width,
        height,
        thumbnail: {
          ...storedThumbnail,
          width: thumbnail.info.width,
          height: thumbnail.info.height,
        },
      };
    } catch (error) {
      const cleanup = await Promise.allSettled([deleteObject(key), deleteObject(previewKey)]);
      const failures = cleanup.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (failures.length) {
        throw new AggregateError([error, ...failures], "Image upload and cleanup failed");
      }
      throw error;
    }
  }

  async function get(key: string) {
    assertBrandKey(key);
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!object.Body) throw new Error(`Storage returned no body for ${key}`);
    return {
      bytes: await object.Body.transformToByteArray(),
      contentType: object.ContentType,
    };
  }

  async function deleteObject(key: string) {
    assertBrandKey(key);
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async function signedUrl(key: string, expiresIn = 900) {
    assertBrandKey(key);
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
  }

  return { put, putImage, get, delete: deleteObject, signedUrl, close: () => client.destroy() };
}
