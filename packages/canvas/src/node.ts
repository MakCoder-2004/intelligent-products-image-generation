import "konva/canvas-backend";
import { loadImage } from "canvas";
import Konva from "konva";
import { normalizeCanvasImage } from "./image.ts";
import { buildScene, loadSceneImages } from "./render.ts";
import { migrateDocument } from "./schema.ts";

export { registerFont } from "canvas";

export async function renderPng(input: unknown, resolveImage: (key: string) => Promise<Buffer>) {
  const document = migrateDocument(input);
  const images = await loadSceneImages(document, async (key) => {
    const image = await loadImage(await normalizeCanvasImage(await resolveImage(key)));
    // Konva's node-canvas backend accepts node-canvas images as well as browser images.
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
