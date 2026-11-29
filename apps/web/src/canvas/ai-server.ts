import { envSchema } from "@ipig/core";
import type { Database } from "@ipig/db";
import { objectKey } from "@ipig/db/storage";
import { maskBoundsSchema, type StoredCanvasEdit } from "@ipig/canvas/ai-edit";
import sharp from "sharp";
import { loadProviderSettings } from "../../../../packages/providers/src/registry.ts";

export const canvasEditsEnabled = () =>
  envSchema.shape.PROVIDER_MODE.parse(process.env.PROVIDER_MODE) === "fake";

export async function getCanvasEditEstimates(db: Database) {
  async function estimate(provider: "openai" | "codex") {
    const settings = await loadProviderSettings(db, provider);
    return {
      enabled: settings.enabled,
      usd: Number(settings.estimatedImageCostUsd) + Number(settings.estimatedVisionCostUsd),
    };
  }
  if (!canvasEditsEnabled()) return undefined;
  return { openai: await estimate("openai"), codex: await estimate("codex") };
}

export async function readMask(base64: string, brand: string, designId: string, jobId: string) {
  const bytes = Buffer.from(base64, "base64");
  try {
    const image = sharp(bytes, { limitInputPixels: 1024 ** 2 });
    const meta = await image.metadata();
    if (
      meta.format !== "png" ||
      !meta.hasAlpha ||
      !meta.width ||
      !meta.height ||
      meta.width > 1024 ||
      meta.height > 1024 ||
      (meta.pages ?? 1) > 1
    )
      return;
    const { width, height } = meta;
    const alpha = await image.extractChannel("alpha").raw().toBuffer();
    let xMin = width,
      yMin = height,
      xMax = -1,
      yMax = -1;
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] > 127) continue;
      const x = i % width;
      const y = Math.floor(i / width);
      xMin = Math.min(xMin, x);
      yMin = Math.min(yMin, y);
      xMax = Math.max(xMax, x);
      yMax = Math.max(yMax, y);
    }
    if (xMax < 0) return;
    const mask: StoredCanvasEdit["mask"] = {
      key: objectKey(brand, "canvas-edits", designId, `mask-${jobId}.png`),
      bounds: maskBoundsSchema.parse({
        x: xMin / width,
        y: yMin / height,
        width: (xMax - xMin + 1) / width,
        height: (yMax - yMin + 1) / height,
      }),
    };
    return { bytes, mask };
  } catch {
    return undefined;
  }
}
