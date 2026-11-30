import "konva/napi-backend";
import Konva from "konva";
import sharp from "sharp";
import { loadNodeImage, registerDocumentFonts } from "./font-node.ts";
import { rasterizeSceneImage } from "./image.ts";
import { buildScene, loadSceneImages } from "./render.ts";
import { canvasFormatId, migrateDocument, type CanvasDocument } from "./schema.ts";
import { availableFormats } from "./formats.ts";
import { positionTemplate, type TemplateImage } from "./templates.ts";

export { registerFont } from "./font-node.ts";

export async function positionTemplateForRender(
  document: CanvasDocument,
  image: TemplateImage,
  resolveFont: (key: string) => Promise<Buffer>,
) {
  for (const snapshot of availableFormats(document)) {
    await registerDocumentFonts(snapshot, resolveFont);
  }
  return positionTemplate(document, image);
}

export async function flattenCanvas(
  input: unknown,
  format: string,
  encoding: "png" | "jpeg",
  resolveImage: (key: string) => Promise<Buffer>,
  resolveFont?: (key: string) => Promise<Buffer>,
) {
  const document = migrateDocument(input);
  const snapshot = availableFormats(document).find(({ size }) => canvasFormatId(size) === format);
  if (!snapshot) return;
  const png = await renderPng({ ...snapshot, version: document.version }, resolveImage, resolveFont);
  return encoding === "png" ? png :
    sharp(png).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}

export async function renderPng(
  input: unknown,
  resolveImage: (key: string) => Promise<Buffer>,
  resolveFont: (key: string) => Promise<Buffer> = resolveImage,
) {
  const document = migrateDocument(input);
  await registerDocumentFonts(document, resolveFont);
  const images = await loadSceneImages(document, async (key, size) => {
    const image = await loadNodeImage(await rasterizeSceneImage(await resolveImage(key), size));
    // The Node backend accepts its native image objects through Konva's browser-shaped API.
    return {
      source: image as unknown as CanvasImageSource,
      width: image.width,
      height: image.height,
    };
  });
  const stage = new Konva.Stage(document.size);
  try {
    const layer = new Konva.Layer({ listening: false });
    layer.add(buildScene(document, images).artboard);
    stage.add(layer);
    const png = stage.toDataURL({ ...document.size, mimeType: "image/png", pixelRatio: 1 });
    return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
  } finally {
    stage.destroy();
  }
}
