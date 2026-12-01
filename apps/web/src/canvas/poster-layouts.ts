import { safeArea } from "@ipig/canvas/formats";
import { canvasLayerSchema, type CanvasLayer, type CanvasSize } from "@ipig/canvas/schema";
import { emptyKit, type CanvasKit } from "./asset-types";
import type { PosterPhoto } from "./poster-photo";
import { presetFont } from "./presets";

export const posterLayouts = ["signature", "lookbook", "launch"] as const;
export type PosterLayout = (typeof posterLayouts)[number];
export const ornaments = ["diamond", "spark", "corners", "rule"] as const;
export type Ornament = (typeof ornaments)[number];

type Palette = { paper: string; ink: string; accent: string };
type Rect = { x: number; y: number; width: number; height: number };
type PosterText = Rect & {
  type: "text";
  role: "heading" | "label";
  text: string;
  color: string;
  fontSize: number;
  align: "start" | "center";
};
type PosterShape = Rect & { type: "shape"; color: string; rotation?: number; radius?: number };
export type PosterPiece = PosterText | PosterShape;
type PosterSection = { role: "posterTitle" | "posterLabel" | "posterMount"; pieces: PosterPiece[] };

function luminance(hex: string) {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

export function posterPalette(kit: CanvasKit, colors: { ink: string; surface: string; accent: string }): Palette {
  const { primary, secondary, neutral, accent: brandAccent } = kit.palette;
  const brandColors = Object.values(kit.palette).sort((a, b) => luminance(a) - luminance(b));
  const lightest = brandColors.at(-1);
  const paper = neutral && luminance(neutral) >= 0.5 ? neutral
    : lightest && luminance(lightest) >= 0.5 ? lightest : colors.surface;
  const contrast = (a: string, b: string) => {
    const pair = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (pair[1] + 0.05) / (pair[0] + 0.05);
  };
  const readable = (background: string, preferred: string) =>
    contrast(background, preferred) >= 4.5 ? preferred
      : contrast(background, colors.ink) >= contrast(background, colors.surface)
        ? colors.ink : colors.surface;
  const ink = readable(paper, brandColors[0] ?? colors.ink);
  const accent = [brandAccent, primary, secondary].find((color) => color && contrast(paper, color) >= 1.8)
    ?? colors.accent;
  return { paper, ink, accent };
}

const block = (x: number, y: number, width: number, height: number, color: string): PosterShape =>
  ({ type: "shape", x, y, width, height, color });

export function posterSections(
  layout: PosterLayout,
  size: CanvasSize,
  palette: Palette,
  copy: { heading: string; label: string; direction: "ltr" | "rtl" },
  photo?: PosterPhoto,
): PosterSection[] {
  const safe = safeArea(size);
  const edge = safe.x / size.width;
  const top = safe.y / size.height;
  const bottom = (safe.y + safe.height) / size.height;
  const aspect = size.width / size.height;
  const rule = Math.min(aspect, 1) * 0.0016;
  const { ink, paper, accent } = palette;

  function text(
    role: PosterText["role"], x: number, y: number, width: number, color: string, font: number,
    align: PosterText["align"] = "start",
  ): PosterText {
    const title = copy[role];
    const length = Math.max(...title.split("\n").map((line) => [...line].length), 1);
    const fontSize = Math.min(font, (1.8 * width) / (0.63 * length));
    return { type: "text", role, text: title, x, y, width, height: fontSize * aspect * 2.4, color, fontSize, align };
  }

  const rtl = copy.direction === "rtl";
  const textWidth = 1 - 2 * edge;
  if (layout !== "launch") {
    const editorial = layout === "lookbook";
    const width = Math.min(editorial ? 0.46 : 0.34, textWidth / 2);
    const font = Math.min(editorial ? 0.084 : 0.036, (editorial ? 0.073 : 0.035) / aspect);
    const labelFont = Math.min(0.022, 0.022 / aspect);
    const lead = labelFont * aspect + (editorial ? 0.017 : 0.01) * Math.min(aspect, 1);
    const height = font * aspect * 2.4 + lead;
    const xs = rtl ? [1 - edge - width, edge] : [edge, 1 - edge - width];
    const ys = editorial ? [top + 0.034, bottom - height] : [bottom - height, top];
    const spots = ys.flatMap((y, row) => xs.map((x, column) => {
      const sample = photo?.({ x, y, width, height });
      return { x, y, sample, score: (sample?.activity ?? 0) + row * 0.035 + column * 0.006 };
    }));
    const { x, y, sample } = spots.sort((a, b) => a.score - b.score)[0];
    const color = sample && sample.brightness < 0.53 ? paper : ink;
    const lineWidth = 0.044;
    const lineColor = sample && (sample.brightness < 0.4 || sample.brightness > 0.82) ? color : accent;
    return [{ role: "posterTitle", pieces: [
      text("label", x, y, width, color, labelFont),
      text("heading", x, y + lead, width, color, font),
      ...(editorial ? [
        block(rtl ? x + width - lineWidth : x, y - labelFont * aspect * 0.85, lineWidth, rule, lineColor),
      ] : []),
    ] }];
  }

  // The paper margins turn the image into an editorial plate while keeping the full central subject.
  const margin = edge * 0.55;
  const photoTop = top + 0.065;
  const photoBottom = bottom - 0.105;
  const heading = Math.min(0.058, 0.058 / aspect);
  const label = Math.min(0.025, 0.025 / aspect);
  return [
    { role: "posterMount", pieces: [
      block(0, 0, 1, photoTop, paper),
      block(0, photoTop, margin, photoBottom - photoTop, paper),
      block(1 - margin, photoTop, margin, photoBottom - photoTop, paper),
      block(0, photoBottom, 1, 1 - photoBottom, paper),
    ] },
    { role: "posterLabel", pieces: [
      text("label", margin, photoTop - label * aspect * 1.72, 1 - margin * 2, ink, label, "center"),
    ] },
    { role: "posterTitle", pieces: [
      block(margin, photoBottom + 0.018, 1 - margin * 2, rule, accent),
      text("heading", margin, photoBottom + 0.034, 1 - margin * 2, ink, heading),
    ] },
  ];
}

function cornerPieces({ x, y, width, height }: Rect, size: CanvasSize, color: string): PosterShape[] {
  const span = Math.min(0.085, width * 0.26, (height * size.height / size.width) * 0.26);
  const rise = span * size.width / size.height;
  const weight = span * 0.055;
  const depth = weight * size.width / size.height;
  return [0, 1].flatMap((column) => [0, 1].flatMap((row) => {
    const start = x + column * width;
    const top = y + row * height;
    return [
      block(start - column * span, top - row * depth, span, depth, color),
      block(start - column * weight, top - row * rise, weight, rise, color),
    ];
  }));
}

export function ornamentPieces(kind: Ornament, size: CanvasSize, color: string): PosterShape[] {
  const aspect = size.width / size.height;
  const span = Math.min(0.11, 0.15 / aspect);
  const mark = span * 0.28;
  switch (kind) {
    case "corners":
      return cornerPieces({ x: 0, y: 0, width: span * 2, height: span * 2 * aspect }, size, color);
    case "rule":
      return [
        block(0, span * 0.27 * aspect, span * 0.85, span * 0.025 * aspect, color),
        { ...block(span, 0, mark, mark * aspect, color), rotation: 45 },
        block(span * 1.37, span * 0.27 * aspect, span * 0.85, span * 0.025 * aspect, color),
      ];
    case "spark":
      return [
        { ...block(span * 0.46, 0, span * 0.08, span * aspect, color), radius: 0.01 },
        { ...block(0, span * 0.46 * aspect, span, span * 0.08 * aspect, color), radius: 0.01 },
        { ...block(span * 1.03, 0, mark * 0.65, mark * 0.65 * aspect, color), rotation: 45 },
      ];
    case "diamond":
      return [
        { ...block(span * 0.45, 0, span * 0.7, span * 0.7 * aspect, color), rotation: 45 },
        { ...block(span * 1.13, span * 0.32 * aspect, mark, mark * aspect, color), rotation: 45 },
      ];
  }
}

export function importPosterPieces(
  pieces: PosterPiece[],
  kit: CanvasKit,
  direction: "ltr" | "rtl",
): CanvasLayer[] {
  return pieces.map((piece) => {
    const { type, x, y, width, height, color } = piece;
    const base = { id: crypto.randomUUID(), x, y, width, height, color };
    if (type === "shape") return canvasLayerSchema.parse({
      ...base, type, shape: "rectangle", radius: piece.radius, rotation: piece.rotation,
    });
    return canvasLayerSchema.parse({
      ...base,
      type,
      ...presetFont(piece.role === "heading" ? "heading" : "body", kit, direction),
      text: piece.text,
      direction,
      fontSize: piece.fontSize,
      align: piece.align,
      lineHeight: 1.05,
      weight: "normal",
    });
  });
}

export function insertOrnament(kind: Ornament, name: string, size: CanvasSize, color: string) {
  const children = importPosterPieces(ornamentPieces(kind, size, color), emptyKit, "ltr");
  return canvasLayerSchema.parse({
    type: "group", id: crypto.randomUUID(), name, x: 0.18, y: 0.18, width: 0.24, height: 0.2, children,
  });
}
