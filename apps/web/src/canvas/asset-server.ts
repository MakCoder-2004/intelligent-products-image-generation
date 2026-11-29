import { addBrandFont, getBrand } from "@ipig/db";
import {
  addCanvasSticker,
  hasCanvasSticker,
  listCanvasStickers,
} from "@ipig/db/canvas-asset-queries";
import { createStorage, objectKey } from "@ipig/db/storage";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSelectedBrandId } from "../brand/selection";
import { readBrandAsset } from "../app/(studio)/brands/asset-files";
import { emptyKit } from "./asset-types";
import { readCanvasImage, withCanvasDatabase } from "./server";
import { imageAssetSize, readSticker } from "./sticker-files";

export async function getCanvasBrand(sourceKey: string) {
  const [owner, collection] = sourceKey.split("/");
  const brandId = collection === "dev-storage" ? await getSelectedBrandId() : owner;
  return brandId && z.uuid().safeParse(brandId).success
    ? withCanvasDatabase((db) => getBrand(db, brandId))
    : undefined;
}

export async function getCanvasKit(sourceKey: string) {
  const brand = await getCanvasBrand(sourceKey);
  if (!brand || brand.archivedAt) return emptyKit;
  const imagesAllowed = sourceKey.startsWith(`${brand.id}/`);
  const stickers = imagesAllowed
    ? await withCanvasDatabase((db) => listCanvasStickers(db, brand.id))
    : [];
  return {
    name: brand.name,
    palette: brand.palette,
    fonts: brand.fonts.map(({ key, family }) => ({ key, family })),
    logo: imagesAllowed && Boolean(brand.logo),
    imagesAllowed,
    stickers: stickers.map(({ name, file }) => ({ name, key: file.key })),
  };
}

export async function saveCanvasSticker(brandId: string, file: File) {
  const image = await readSticker(file);
  if (!image) return;
  const key = objectKey(brandId, "canvas-stickers", randomUUID(), image.name);
  const storage = createStorage(brandId);
  try {
    const stored = await storage.put(key, image.bytes, image.contentType);
    const saved = await withCanvasDatabase((db) =>
      addCanvasSticker(db, brandId, image.name, stored),
    );
    if (!saved) {
      await storage.delete(key);
      return;
    }
    return { key, name: saved.name, width: image.width, height: image.height };
  } catch (error) {
    if (
      (await withCanvasDatabase((db) => hasCanvasSticker(db, brandId, key)).catch(() => true)) ===
      false
    )
      await storage.delete(key).catch(() => {});
    throw error;
  } finally {
    storage.close();
  }
}

export async function saveCanvasFont(brandId: string, input: unknown) {
  const font = await readBrandAsset("font", input);
  if (!font) return false;
  const key = objectKey(brandId, "brand-assets", randomUUID(), font.name);
  const storage = createStorage(brandId);
  try {
    const stored = await storage.put(key, font.bytes, font.contentType);
    const saved = await withCanvasDatabase((db) =>
      addBrandFont(db, brandId, { ...stored, family: font.family }),
    );
    if (!saved) await storage.delete(key);
    return Boolean(saved);
  } catch (error) {
    const latest = await withCanvasDatabase((db) => getBrand(db, brandId)).catch(() => undefined);
    if (latest && !latest.fonts.some((font) => font.key === key))
      await storage.delete(key).catch(() => {});
    throw error;
  } finally {
    storage.close();
  }
}

export async function snapshotCanvasLogo(
  brand: NonNullable<Awaited<ReturnType<typeof getCanvasBrand>>>,
) {
  if (!brand.logo) return;
  const [, , version, , name] = brand.logo.key.split("/");
  const key = objectKey(brand.id, "canvas-logos", version, name);
  const existing = await readCanvasImage(key);
  const image = existing ?? (await readCanvasImage(brand.logo.key));
  if (!image?.contentType) return;
  const size = await imageAssetSize(image.bytes, image.contentType);
  if (!size) return;
  if (!existing) {
    const storage = createStorage(brand.id);
    try {
      await storage.put(key, image.bytes, image.contentType);
    } finally {
      storage.close();
    }
  }
  return { key, name, ...size };
}
