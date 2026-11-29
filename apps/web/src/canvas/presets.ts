import { canvasLayerSchema, type CanvasLayer, type TextLayer } from "@ipig/canvas/schema";
import type { CanvasKit, ImageAsset } from "./asset-types";

export const presets = [
  "heading",
  "subheading",
  "body",
  "price",
  "priceTag",
  "shop",
  "newBadge",
  "saleBadge",
] as const;
export type Preset = (typeof presets)[number];
export const shapes = ["rectangle", "circle", "line", "frame"] as const;

const placement = () => ({ id: crypto.randomUUID(), x: 0.12, y: 0.12, width: 0.72, height: 0.13 });

export function presetFont(
  kind: Preset | "text",
  kit: CanvasKit,
  direction: TextLayer["direction"],
) {
  const preferred = kind === "heading" ? kit.fonts[0] : (kit.fonts[1] ?? kit.fonts[0]);
  return preferred
    ? { fontFamily: preferred.family, fontKey: preferred.key }
    : {
        fontFamily:
          direction === "rtl" ? "Cairo" : kind === "heading" ? "Playfair Display" : "Inter",
      };
}

export function insertText(
  kind: Preset | "text",
  text: string,
  direction: TextLayer["direction"],
  kit: CanvasKit,
  colors: { ink: string; surface: string; accent: string },
) {
  const badge =
    kind === "priceTag" || kind === "shop" || kind === "newBadge" || kind === "saleBadge";
  const size = { heading: 0.1, subheading: 0.072, body: 0.05, price: 0.06, text: 0.07 };
  const textLayer = {
    ...placement(),
    type: "text",
    ...presetFont(kind, kit, direction),
    text,
    direction,
    fontSize: kind in size ? size[kind as keyof typeof size] : 0.047,
    weight: kind === "body" || kind === "text" ? "normal" : "bold",
    align: badge ? "center" : "start",
    color: badge ? (kit.palette.neutral ?? colors.surface) : (kit.palette.primary ?? colors.ink),
  };
  if (!badge) return canvasLayerSchema.parse(textLayer);

  const width = 0.42;
  const height = 0.095;
  const fill =
    kind === "shop" || kind === "newBadge"
      ? (kit.palette.primary ?? colors.ink)
      : (kit.palette.accent ?? colors.accent);
  return canvasLayerSchema.parse({
    ...placement(),
    type: "group",
    name: text,
    width,
    height,
    children: [
      {
        ...placement(),
        type: "shape",
        shape: "rectangle",
        x: 0,
        y: 0,
        width,
        height,
        radius: 0.026,
        color: fill,
      },
      { ...textLayer, x: 0, y: 0.023, width, height: 0.065 },
    ],
  });
}

export function insertShape(
  shape: (typeof shapes)[number],
  kit: CanvasKit,
  color: string,
  aspect: number,
) {
  return canvasLayerSchema.parse({
    ...placement(),
    type: "shape",
    shape,
    width: shape === "circle" ? Math.min(0.28, 0.28 / aspect) : 0.28,
    height: shape === "circle" ? Math.min(0.28, 0.28 * aspect) : shape === "line" ? 0.035 : 0.19,
    color: kit.palette.secondary ?? color,
    stroke: kit.palette.primary ?? color,
    strokeWidth: shape === "line" || shape === "frame" ? 0.005 : 0,
    radius: shape === "rectangle" ? 0.018 : 0,
  });
}

export function insertImage(
  image: ImageAsset,
  type: "sticker" | "logo",
  size: { width: number; height: number },
): CanvasLayer {
  const ratio = (image.height * size.width) / (image.width * size.height);
  const width = Math.min(0.3, 0.3 / ratio);
  return canvasLayerSchema.parse({
    ...placement(),
    type,
    key: image.key,
    name: image.name.slice(0, 100),
    width,
    height: width * ratio,
  });
}
