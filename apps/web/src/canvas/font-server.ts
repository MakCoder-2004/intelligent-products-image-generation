import { documentFontKeys, type CanvasDocument } from "@ipig/canvas/schema";
import { getBrand } from "@ipig/db";
import { createStorage } from "@ipig/db/storage";
import { z } from "zod";
import { getCanvasBrand } from "./asset-server";
import { withCanvasDatabase } from "./server";

export async function readCanvasFont(sourceKey: string, document: CanvasDocument, key: string) {
  const [owner] = key.split("/");
  const currentBrand = await getCanvasBrand(sourceKey);
  const historicalDevFont =
    sourceKey.split("/")[1] === "dev-storage" &&
    [document, ...document.formats].some((format) => documentFontKeys(format).includes(key)) &&
    z.uuid().safeParse(owner).success;
  const brand =
    currentBrand?.id === owner
      ? currentBrand
      : historicalDevFont
        ? await withCanvasDatabase((db) => getBrand(db, owner))
        : undefined;
  const font = brand?.fonts.find((item) => item.key === key);
  if (!font || !brand || !font.contentType.startsWith("font/")) return;
  const storage = createStorage(brand.id);
  try {
    const file = await storage.get(font.key);
    return { bytes: file.bytes, contentType: font.contentType };
  } finally {
    storage.close();
  }
}
