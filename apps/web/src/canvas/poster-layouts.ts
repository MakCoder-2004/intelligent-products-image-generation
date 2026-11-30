import { safeArea } from "@ipig/canvas/formats";
import { canvasLayerSchema, type CanvasLayer, type CanvasSize } from "@ipig/canvas/schema";
import { emptyKit, type CanvasKit } from "./asset-types";
import { presetFont } from "./presets";

export const posterLayouts = ["signature", "lookbook", "launch"] as const;
export type PosterLayout = (typeof posterLayouts)[number];
export const ornaments = ["diamond", "spark", "corners", "rule"] as const;
export type Ornament = (typeof ornaments)[number];

type Palette = { paper: string; ink: string; accent: string; soft: string; onAccent: string };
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
type PosterSection = { role: "posterTitle" | "posterLabel" | "ornaments.corners"; pieces: PosterPiece[] };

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
  return { paper, ink, accent, soft: secondary ?? paper, onAccent: readable(accent, paper) };
}

const block = (x: number, y: number, width: number, height: number, color: string): PosterShape =>
  ({ type: "shape", x, y, width, height, color });

export function posterSections(
  layout: PosterLayout,
  size: CanvasSize,
  palette: Palette,
  copy: { heading: string; label: string; direction: "ltr" | "rtl" },
): PosterSection[] {
  const safe = safeArea(size);
  const edge = safe.x / size.width;
  const top = safe.y / size.height;
  const bottom = (safe.y + safe.height) / size.height;
  const aspect = size.width / size.height;
  const unit = Math.min(aspect, 1);
  const headingSize = Math.min(0.066, 0.076 / aspect);
  const rule = 0.004 * unit;
  const { ink, paper, accent, soft, onAccent } = palette;

  function text(
    role: PosterText["role"], x: number, y: number, width: number, color: string,
    align: PosterText["align"] = "start",
  ): PosterText {
    const fontSize = role === "heading" ? headingSize : headingSize * 0.41;
    return { type: "text", role, text: copy[role], x, y, width, height: fontSize * aspect * 2.3, color, fontSize, align };
  }

  const rtl = copy.direction === "rtl";
  const start = (x: number, width: number) => rtl ? 1 - x - width : x;
  const textWidth = 1 - 2 * edge;
  const titleHeight = headingSize * aspect;
  const captionY = bottom - titleHeight * 2.65;
  if (layout === "signature") {
    const height = titleHeight * 3.6;
    return [{ role: "posterTitle", pieces: [
      block(edge, captionY - titleHeight * 0.95, textWidth, height, paper),
      block(start(edge + 0.035, 0.1), captionY - titleHeight * 0.32, 0.1, rule, accent),
      text("label", edge + 0.035, captionY, textWidth - 0.07, ink),
      text("heading", edge + 0.035, captionY + titleHeight * 0.58, textWidth - 0.07, ink),
    ] }];
  }
  if (layout === "lookbook") {
    const deck = 0.68;
    const inset = 0.045;
    const x = start(edge, deck);
    return [{ role: "posterTitle", pieces: [
      block(x, captionY - titleHeight * 0.7, deck, titleHeight * 3.35, ink),
      block(start(edge, 0.007), captionY - titleHeight * 0.7, 0.007, titleHeight * 3.35, accent),
      text("label", x + inset, captionY, deck - inset * 2, paper),
      text("heading", x + inset, captionY + titleHeight * 0.58, deck - inset * 2, paper),
    ] }];
  }
  const badgeWidth = Math.min(0.56, textWidth);
  const headingInset = [...copy.heading].length > 20 || copy.heading.includes("\n") ? 0.27 : 0.72;
  const frame = cornerPieces({ x: edge, y: top, width: textWidth, height: bottom - top }, size, paper);
  return [
    { role: "ornaments.corners", pieces: frame },
    { role: "posterLabel", pieces: [
      block((1 - badgeWidth) / 2, top, badgeWidth, titleHeight * 1.15, accent),
      text("label", (1 - badgeWidth) / 2 + 0.025, top + titleHeight * 0.29, badgeWidth - 0.05, onAccent, "center"),
    ] },
    { role: "posterTitle", pieces: [
      block(edge, captionY, textWidth, titleHeight * 2.65, soft),
      // A paper field keeps the type readable even when the brand's secondary color is dark.
      block(edge + 0.012, captionY + titleHeight * 0.16, textWidth - 0.024, titleHeight * 2.33, paper),
      text("heading", edge + 0.04, captionY + titleHeight * headingInset, textWidth - 0.08, ink, "center"),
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
      weight: piece.role === "heading" ? "bold" : "normal",
    });
  });
}

export function insertOrnament(kind: Ornament, name: string, size: CanvasSize, color: string) {
  const children = importPosterPieces(ornamentPieces(kind, size, color), emptyKit, "ltr");
  return canvasLayerSchema.parse({
    type: "group", id: crypto.randomUUID(), name, x: 0.18, y: 0.18, width: 0.24, height: 0.2, children,
  });
}
