import sharp from "sharp";
import { maxCanvasDimension } from "./schema.ts";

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
