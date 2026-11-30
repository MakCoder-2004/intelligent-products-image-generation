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
const signedUnit = z.number().min(-1).max(1);
const adjustment = z.number().min(-100).max(100);
export const canvasSizeSchema = z.strictObject({ width: dimension, height: dimension });
export type CanvasSize = z.infer<typeof canvasSizeSchema>;
export const canvasFormatId = ({ width, height }: CanvasSize) => `${width}x${height}`;
export const resizeModeSchema = z.enum(["crop", "color", "blur", "extend"]);
export type ResizeMode = z.infer<typeof resizeModeSchema>;
export const lightEffectSchema = z.enum(["glow", "sparkle", "leak", "window", "leaf"]);
export type LightEffect = z.infer<typeof lightEffectSchema>;
export const effectBlendModeSchema = z.enum(["screen", "overlay", "multiply", "soft-light"]);
export const fullImageCrop = { x: 0, y: 0, width: 1, height: 1 };
const cropSchema = z.strictObject({
  x: unit, y: unit, width: z.number().min(0.05).max(1), height: z.number().min(0.05).max(1),
}).refine(({ x, y, width, height }) => x + width <= 1.000001 && y + height <= 1.000001);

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
  hidden: z.boolean().default(false),
  locked: z.boolean().default(false),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  scale: z.number().min(0.01).max(100).default(1),
  blendMode: blendMode.default("source-over"),
});

const asset = layer.extend({ key: imageKeySchema });
const gradient = z.strictObject({
  angle: z.number().min(-360).max(360),
  stops: z
    .array(z.strictObject({ offset: unit, color }))
    .min(2)
    .max(12),
});
const leafSchema = z.discriminatedUnion("type", [
  asset.extend({ type: z.literal("image") }),
  asset.extend({ type: z.literal("logo") }),
  asset.extend({ type: z.literal("sticker") }),
  layer.extend({
    type: z.literal("text"),
    text: z.string().max(2000),
    fontFamily: z.string().min(1).max(200),
    fontKey: imageKeySchema.optional(),
    fontSize: span,
    weight: z.enum(["normal", "bold"]).default("normal"),
    align: z.enum(["start", "center", "end"]).default("start"),
    direction: z.enum(["ltr", "rtl"]).default("ltr"),
    color,
    lineHeight: z.number().min(0.5).max(4).default(1.2),
    letterSpacing: signedUnit.default(0),
    shadow: z
      .strictObject({
        color,
        opacity: unit,
        blur: unit,
        x: signedUnit,
        y: signedUnit,
      })
      .nullable()
      .default(null),
    outline: z.strictObject({ color, width: unit }).nullable().default(null),
    gradient: gradient.nullable().default(null),
    curve: z
      .strictObject({
        radius: z.number().min(0.01).max(4),
        angle: z.number().min(-360).max(360),
      })
      .default({ radius: 0.25, angle: 0 }),
  }),
  layer.extend({
    type: z.literal("shape"),
    shape: z.enum(["rectangle", "ellipse", "circle", "line", "frame"]),
    color,
    stroke: color.default("#000000"),
    strokeWidth: unit.default(0),
    radius: unit.default(0),
    placeholderKey: imageKeySchema.optional(),
  }),
  layer.extend({ type: z.literal("effect"), color, edgeColor: color, effect: lightEffectSchema.optional() }),
]);

export type CanvasGroup = z.infer<typeof layer> & { type: "group"; children: CanvasLayer[] };
export type CanvasLayer = z.infer<typeof leafSchema> | CanvasGroup;
export type TextLayer = Extract<CanvasLayer, { type: "text" }>;
export type ShapeLayer = Extract<CanvasLayer, { type: "shape" }>;

const groupSchema = layer.extend({
  type: z.literal("group"),
  get children(): z.ZodArray<z.ZodType<CanvasLayer>> {
    return z.array(canvasLayerSchema).min(1).max(100);
  },
});
export const canvasLayerSchema = z.union([leafSchema, groupSchema]);

function validTree(input: unknown) {
  if (!input || typeof input !== "object" || !("layers" in input) || !Array.isArray(input.layers))
    return false;
  const pending = input.layers.map((item: unknown) => ({ item, depth: 1 }));
  const ids = new Set<unknown>();
  while (pending.length) {
    const { item, depth } = pending.pop()!;
    if (
      !item ||
      typeof item !== "object" ||
      !("id" in item) ||
      ids.has(item.id) ||
      ids.size >= 100 ||
      depth > 8 ||
      pending.length >= 100
    )
      return false;
    ids.add(item.id);
    if (
      "type" in item &&
      item.type === "group" &&
      "children" in item &&
      Array.isArray(item.children)
    ) {
      if (item.children.length + pending.length + ids.size > 100) return false;
      for (const child of item.children) pending.push({ item: child, depth: depth + 1 });
    }
  }
  return true;
}

const canvasSnapshotSchema = z.strictObject({
    size: canvasSizeSchema,
    background: color.default("#ffffff"),
    baseImage: z.strictObject({
      key: imageKeySchema,
      fit: z.enum(["contain", "cover"]).default("contain"),
      adjustments: adjustmentsSchema.default(neutralAdjustments),
      crop: cropSchema.default(fullImageCrop),
      rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
      flipX: z.boolean().default(false),
      flipY: z.boolean().default(false),
      zoom: z.number().min(1).max(4).default(1),
      offsetX: signedUnit.default(0),
      offsetY: signedUnit.default(0),
      resizeMode: resizeModeSchema.optional(),
    }),
    layers: z.array(canvasLayerSchema).max(100),
});

export type CanvasSnapshot = z.infer<typeof canvasSnapshotSchema>;
export const canvasTemplateSnapshotSchema = z.custom(validTree, "Invalid canvas layer tree").pipe(
  canvasSnapshotSchema.extend({ baseImage: canvasSnapshotSchema.shape.baseImage.omit({ key: true }) }),
);
const snapshotSchema = z.custom(validTree, "Invalid canvas layer tree").pipe(canvasSnapshotSchema);
export const canvasDocumentSchema = z.custom(validTree, "Invalid canvas layer tree").pipe(
  canvasSnapshotSchema.extend({
    version: z.literal(1),
    formats: z.array(snapshotSchema).default([]),
  }).refine(({ size, formats }) =>
    new Set([size, ...formats.map((format) => format.size)].map(canvasFormatId)).size === formats.length + 1,
  "Canvas formats must have unique dimensions"),
);

export type CanvasDocument = z.infer<typeof canvasDocumentSchema>;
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

export const isHidden = (item: CanvasLayer) => item.hidden || !item.visible;

export function allLayers(layers: readonly CanvasLayer[]): CanvasLayer[] {
  return layers.flatMap((item) =>
    item.type === "group" ? [item, ...allLayers(item.children)] : [item],
  );
}

export function layerImageKey(item: CanvasLayer) {
  if ("key" in item) return item.key;
  if (item.type === "shape" && item.shape === "frame") return item.placeholderKey;
}

export function imageKeys(document: CanvasSnapshot) {
  return [
    ...new Set([
      document.baseImage.key,
      ...allLayers(document.layers).flatMap((item) => layerImageKey(item) ?? []),
    ]),
  ];
}

export function formatImageKeys(document: CanvasDocument) {
  return [...new Set([document, ...document.formats].flatMap(imageKeys))];
}

export function documentFontKeys(document: CanvasSnapshot) {
  return [
    ...new Set(
      allLayers(document.layers).flatMap((item) =>
        item.type === "text" && item.fontKey ? [item.fontKey] : [],
      ),
    ),
  ];
}
