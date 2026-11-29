import "konva/napi-backend";
import Konva from "konva";
import { loadNodeImage, registerDocumentFonts } from "./font-node.ts";
import { rasterizeSceneImage } from "./image.ts";
import { buildScene, loadSceneImages } from "./render.ts";
import { migrateDocument } from "./schema.ts";

export { registerFont } from "./font-node.ts";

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
