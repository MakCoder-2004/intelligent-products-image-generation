import { formatImageKeys, imageKeySchema, type CanvasDocument } from "@ipig/canvas/schema";
import { createStorage } from "@ipig/db/storage";

export async function flattenDesign(
  brandId: string,
  document: CanvasDocument,
  format: string,
  encoding: "png" | "jpeg",
  environment: NodeJS.ProcessEnv = process.env,
) {
  const { flattenCanvas } = await import("@ipig/canvas/node");
  const images = new Set(formatImageKeys(document));
  const storage = createStorage(brandId, environment);
  try {
    const read = async (key: string, type: "image" | "font") => {
      if (!imageKeySchema.parse(key).startsWith(`${brandId}/`))
        throw new Error("Invalid canvas asset scope");
      const file = await storage.get(key);
      if (!file.contentType?.startsWith(`${type}/`) || !file.bytes.byteLength) {
        throw new Error("Missing canvas asset");
      }
      return Buffer.from(file.bytes);
    };
    return await flattenCanvas(
      document,
      format,
      encoding,
      (key) => {
        if (!images.has(key)) throw new Error("Invalid canvas image");
        return read(key, "image");
      },
      (key) => read(key, "font"),
    );
  } finally {
    storage.close();
  }
}
