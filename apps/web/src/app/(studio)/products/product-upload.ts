import { randomUUID } from "node:crypto";
import { productNameFromFilename, productSkuSchema, type ProviderId } from "@ipig/core";
import type { Database } from "@ipig/db";
import type { createBoss } from "@ipig/db/jobs";
import { createProductWithAnalysisJob, getBrandProduct } from "@ipig/db/product-queries";
import { createStorage, objectKey } from "@ipig/db/storage";
import sharp from "sharp";

const imageFormats = {
  jpeg: { extension: "jpg", contentType: "image/jpeg" },
  png: { extension: "png", contentType: "image/png" },
  webp: { extension: "webp", contentType: "image/webp" },
};

export class InvalidProductPhoto extends Error {}

export async function uploadProduct(
  db: Database,
  boss: ReturnType<typeof createBoss>,
  input: {
    brandId: string;
    productId: string;
    filename: string;
    bytes: Uint8Array<ArrayBuffer>;
    provider: ProviderId;
  },
) {
  const { brandId, productId, filename, bytes } = input;
  if (await getBrandProduct(db, brandId, productId)) return;
  const metadata = await sharp(bytes)
    .metadata()
    .catch(() => null);
  const format = metadata?.format;
  if (format !== "jpeg" && format !== "png" && format !== "webp") {
    throw new InvalidProductPhoto("Unsupported product photo format");
  }
  const { extension, contentType } = imageFormats[format];
  const derivedSku = productNameFromFilename(filename).slice(0, 200);
  const sku = productSkuSchema.parse(derivedSku || productId);
  const storage = createStorage(brandId);
  try {
    // Fresh object keys keep concurrent retries from deleting another request's stored image.
    const key = objectKey(brandId, "products", productId, `${randomUUID()}.${extension}`);
    const image = await storage.putImage({ key, bytes, contentType });
    const discardImage = () =>
      Promise.all([storage.delete(key), storage.delete(image.thumbnail.key)]);
    let inserted: boolean;
    try {
      inserted = await createProductWithAnalysisJob(db, boss, { ...input, sku, image });
    } catch (error) {
      const current = await getBrandProduct(db, brandId, productId);
      if (current?.image.key === key) return;
      await discardImage();
      throw error;
    }
    if (!inserted) await discardImage();
  } finally {
    storage.close();
  }
}
