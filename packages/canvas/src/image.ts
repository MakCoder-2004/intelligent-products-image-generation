import sharp from "sharp";
import { maxCanvasDimension } from "./schema.ts";
import type { RasterSize } from "./render.ts";

// Decode every source through the same orientation and color pipeline before drawing it.
export function normalizeCanvasImage(bytes: Uint8Array) {
  return sharp(bytes)
    .autoOrient()
    .resize({
      width: maxCanvasDimension,
      height: maxCanvasDimension,
      fit: "inside",
      withoutEnlargement: true,
    })
    .toColourspace("srgb")
    .png()
    .toBuffer();
}

export async function rasterizeSceneImage(bytes: Uint8Array, target: RasterSize) {
  const info = await sharp(bytes).metadata();
  if (info.format !== "svg" || !info.width || !info.height) return normalizeCanvasImage(bytes);
  const width = Math.min(maxCanvasDimension, target.width);
  const height = Math.min(maxCanvasDimension, target.height);
  const fit = Math.max(width / info.width, height / info.height);
  const cap = maxCanvasDimension / Math.max(info.width, info.height);
  const scale = Math.min(fit, cap);
  const density = Math.max(1, Math.min(100000, Math.ceil(72 * scale)));
  return sharp(bytes, { density })
    .resize({
      width: Math.max(1, Math.round(info.width * scale)),
      height: Math.max(1, Math.round(info.height * scale)),
      fit: "fill",
    })
    .toColourspace("srgb")
    .png()
    .toBuffer();
}
