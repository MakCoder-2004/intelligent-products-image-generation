import { imageKeySchema, maxCanvasDimension } from "@ipig/canvas/schema";
import type { SceneImage } from "@ipig/canvas/render";
import { z } from "zod";

export const imageAsset = z.object({
  key: imageKeySchema,
  name: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type ImageAsset = z.infer<typeof imageAsset>;

export const canvasKit = z.object({
  name: z.string(),
  palette: z.partialRecord(
    z.enum(["primary", "secondary", "neutral", "accent"]),
    z.string().regex(/^#[\da-f]{6}$/iu),
  ),
  fonts: z.array(z.object({ key: imageKeySchema, family: z.string() })),
  logo: z.boolean(),
  imagesAllowed: z.boolean(),
  stickers: z.array(imageAsset.omit({ width: true, height: true })),
});
export type CanvasKit = z.infer<typeof canvasKit>;
export const emptyKit: CanvasKit = {
  name: "",
  palette: {},
  fonts: [],
  logo: false,
  imagesAllowed: false,
  stickers: [],
};
export const canvasAssetUrl = (id: string, key: string, size?: { width: number; height: number }) =>
  `/canvas/${id}/asset?${new URLSearchParams({
    key,
    ...(size && {
      width: String(Math.min(maxCanvasDimension, size.width)),
      height: String(Math.min(maxCanvasDimension, size.height)),
    }),
  })}`;

export async function loadCanvasImage(url: string): Promise<SceneImage> {
  const source = new Image();
  source.src = url;
  await source.decode();
  return { source, width: source.naturalWidth, height: source.naturalHeight };
}
