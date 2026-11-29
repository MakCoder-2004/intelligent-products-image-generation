import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { expect, test } from "vitest";
import { createStorage, objectKey, thumbnailKey } from "./storage.ts";

test("uploads an image, serves the original bytes through a signed URL, and stores its thumbnail", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const brandId = randomUUID();
  const key = objectKey(brandId, "products", randomUUID(), "sample image.png");
  const bytes = await sharp({
    create: { width: 640, height: 480, channels: 3, background: "#b38c51" },
  })
    .png()
    .toBuffer();
  const storage = createStorage(brandId);
  try {
    const image = await storage.putImage({ key, bytes, contentType: "image/png" });
    expect(image).toMatchObject({
      key,
      size: bytes.length,
      width: 640,
      height: 480,
      thumbnail: { key: thumbnailKey(key), contentType: "image/webp", width: 400, height: 300 },
    });

    const response = await fetch(await storage.signedUrl(image.key), {
      signal: AbortSignal.timeout(5_000),
    });
    expect(response.ok).toBe(true);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);

    const thumbnail = await storage.get(image.thumbnail.key);
    expect(thumbnail.contentType).toBe("image/webp");
    expect(await sharp(thumbnail.bytes).metadata()).toMatchObject({
      format: "webp",
      width: 400,
      height: 300,
    });
  } finally {
    try {
      await Promise.all([storage.delete(key), storage.delete(thumbnailKey(key))]);
    } finally {
      storage.close();
    }
  }
}, 30_000);

test("rejects keys outside the storage client's brand prefix", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const brandId = randomUUID();
  const key = objectKey(`${brandId}-other`, "products", randomUUID(), "sample.png");
  const storage = createStorage(brandId);
  const bytes = new Uint8Array();
  const error = "Storage key is outside the brand prefix";
  try {
    await expect(storage.put(key, bytes, "image/png")).rejects.toThrow(error);
    await expect(storage.putImage({ key, bytes, contentType: "image/png" })).rejects.toThrow(error);
    await expect(storage.get(key)).rejects.toThrow(error);
    await expect(storage.delete(key)).rejects.toThrow(error);
    await expect(storage.signedUrl(key)).rejects.toThrow(error);
  } finally {
    storage.close();
  }
});
