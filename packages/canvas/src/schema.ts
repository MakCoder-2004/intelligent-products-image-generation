import { z } from "zod";

export const imageKeySchema = z
  .string()
  .max(1024)
  .refine((key) => {
    const parts = key.split("/");
    return (
      parts.length >= 2 &&
      parts.every(
        (part) =>
          part.length > 0 &&
          part !== "." &&
          part !== ".." &&
          !part.includes("\\") &&
          Array.from(part).every((character) => character.charCodeAt(0) >= 32),
      )
    );
  });

export const maxCanvasDimension = 4096;
const dimension = z.number().int().min(1).max(maxCanvasDimension);
const color = z.string().regex(/^#(?:[\da-f]{6}|[\da-f]{8})$/i);
const coordinate = z.number().min(-4).max(4);
const span = z.number().gt(0).max(4);
const unit = z.number().min(0).max(1);
const adjustment = z.number().min(-100).max(100);

export const adjustmentsSchema = z.strictObject({
  exposure: adjustment,
  brightness: adjustment,
  contrast: adjustment,
  highlights: adjustment,
  shadows: adjustment,
  warmth: adjustment,
  saturation: adjustment,
  vignette: z.number().min(0).max(100),
});

export const neutralAdjustments: z.infer<typeof adjustmentsSchema> = {
  exposure: 0,
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  saturation: 0,
  vignette: 0,
};

const blendMode = z.enum(["source-over", "multiply", "screen", "overlay", "soft-light"]);
const layer = z.strictObject({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(100).optional(),
  x: coordinate,
  y: coordinate,
  width: span,
  height: span,
  rotation: z.number().min(-360).max(360).default(0),
  opacity: unit.default(1),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  blendMode: blendMode.default("source-over"),
});

const asset = layer.extend({ key: imageKeySchema });
export const canvasLayerSchema = z.discriminatedUnion("type", [
  asset.extend({ type: z.literal("image") }),
  asset.extend({ type: z.literal("logo") }),
  asset.extend({ type: z.literal("sticker") }),
  layer.extend({
    type: z.literal("text"),
    text: z.string().max(2000),
    fontFamily: z.string().min(1).max(200),
    fontSize: span,
    weight: z.enum(["normal", "bold"]).default("normal"),
    align: z.enum(["start", "center", "end"]).default("start"),
    direction: z.enum(["ltr", "rtl"]).default("ltr"),
    color,
  }),
  layer.extend({
    type: z.literal("shape"),
    shape: z.enum(["rectangle", "ellipse"]),
    color,
  }),
  layer.extend({ type: z.literal("effect"), color, edgeColor: color }),
]);

export const canvasDocumentSchema = z
  .strictObject({
    version: z.literal(1),
    size: z.strictObject({ width: dimension, height: dimension }),
    background: color.default("#ffffff"),
    baseImage: z.strictObject({
      key: imageKeySchema,
      fit: z.enum(["contain", "cover"]).default("contain"),
      adjustments: adjustmentsSchema.default(neutralAdjustments),
    }),
    layers: z.array(canvasLayerSchema).max(100),
  })
  .refine(({ layers }) => new Set(layers.map(({ id }) => id)).size === layers.length, {
    message: "Layer IDs must be unique",
    path: ["layers"],
  });

export type CanvasDocument = z.infer<typeof canvasDocumentSchema>;
export type CanvasLayer = z.infer<typeof canvasLayerSchema>;
export type ImageAdjustments = z.infer<typeof adjustmentsSchema>;

export function migrateDocument(input: unknown): CanvasDocument {
  const { version } = z.object({ version: z.number().int() }).parse(input);
  switch (version) {
    case 1:
      return canvasDocumentSchema.parse(input);
    default:
      throw new Error(`Unsupported canvas document version: ${version}`);
  }
}

export function createBaseDocument(key: string): CanvasDocument {
  return migrateDocument({
    version: 1,
    size: { width: 1080, height: 1350 },
    baseImage: { key },
    layers: [],
  });
}

export function imageKeys(document: CanvasDocument) {
  return [
    ...new Set([
      document.baseImage.key,
      ...document.layers.flatMap((item) => ("key" in item ? [item.key] : [])),
    ]),
  ];
}
