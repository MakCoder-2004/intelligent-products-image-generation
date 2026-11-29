import Konva from "konva";
import type { CanvasLayer, LightEffect } from "./schema.ts";

type EffectLayer = Extract<CanvasLayer, { type: "effect" }>;
type Paint = (
  context: Konva.Context,
  width: number,
  height: number,
  color: string,
  edge: string,
) => void;

function radial(
  context: Konva.Context,
  x: number,
  y: number,
  radius: number,
  color: string,
  edge: string,
) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, edge);
  context.setAttr("fillStyle", gradient);
}

const paints: Record<Exclude<LightEffect, "glow">, Paint> = {
  sparkle(context, width, height, color, edge) {
    const x = width / 2;
    const y = height / 2;
    radial(context, x, y, Math.max(x, y), color, edge);
    context.beginPath();
    context.moveTo(x, 0);
    context.quadraticCurveTo(x * 1.1, y * 0.9, width, y);
    context.quadraticCurveTo(x * 1.1, y * 1.1, x, height);
    context.quadraticCurveTo(x * 0.9, y * 1.1, 0, y);
    context.quadraticCurveTo(x * 0.9, y * 0.9, x, 0);
    context.fill();
  },
  leak(context, width, height, color, edge) {
    const gradient = context.createLinearGradient(0, height / 4, width, height / 2);
    gradient.addColorStop(0, color);
    gradient.addColorStop(0.25, color);
    gradient.addColorStop(1, edge);
    context.setAttr("fillStyle", gradient);
    context.fillRect(0, 0, width, height);
  },
  window(context, width, height, color, edge) {
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, color);
    gradient.addColorStop(0.75, color);
    gradient.addColorStop(1, edge);
    context.setAttr("fillStyle", gradient);
    for (let index = 0; index < 3; index++) {
      const x = width * index * 0.36;
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x + width * 0.07, 0);
      context.lineTo(x + width * 0.34, height);
      context.lineTo(x + width * 0.27, height);
      context.closePath();
      context.fill();
    }
    context.fillRect(0, height * 0.37, width, height * 0.065);
  },
  leaf(context, width, height, color, edge) {
    radial(context, width * 0.38, height * 0.34, Math.max(width, height) * 0.76, color, edge);
    for (let index = 0; index < 9; index++) {
      const x = width * (0.12 + index * 0.078);
      const y = height * (0.08 + index * 0.09);
      const side = index % 2 === 0 ? 1 : -1;
      context.beginPath();
      context.moveTo(x, y);
      context.quadraticCurveTo(
        x + width * side * 0.16,
        y - height * 0.15,
        x + width * side * 0.28,
        y,
      );
      context.quadraticCurveTo(x + width * side * 0.16, y + height * 0.12, x, y);
      context.fill();
    }
    context.beginPath();
    context.moveTo(width * 0.08, 0);
    context.quadraticCurveTo(width * 0.19, height * 0.42, width * 0.85, height * 0.94);
    context.quadraticCurveTo(width * 0.16, height * 0.45, width * 0.06, 0);
    context.fill();
  },
};

export function makeEffect(item: EffectLayer, width: number, height: number) {
  const config = { width, height, globalCompositeOperation: item.blendMode };
  if (!item.effect || item.effect === "glow") {
    return new Konva.Rect({
      ...config,
      fillRadialGradientStartPoint: { x: width / 2, y: height / 2 },
      fillRadialGradientEndPoint: { x: width / 2, y: height / 2 },
      fillRadialGradientStartRadius: 0,
      fillRadialGradientEndRadius: Math.max(width, height) / 2,
      fillRadialGradientColorStops: [0, item.color, 1, item.edgeColor],
    });
  }
  const paint = paints[item.effect];
  return new Konva.Shape({
    ...config,
    fill: item.color,
    sceneFunc: (context) => {
      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();
      paint(context, width, height, item.color, item.edgeColor);
      context.restore();
    },
    hitFunc: (context, shape) => {
      context.beginPath();
      context.rect(0, 0, width, height);
      context.closePath();
      context.fillStrokeShape(shape);
    },
  });
}

const presets = {
  glow: { color: "#fff2cd", edgeColor: "#fff2cd00", blendMode: "screen", opacity: 0.45 },
  sparkle: { color: "#ffffff", edgeColor: "#ffffff00", blendMode: "screen", opacity: 0.85 },
  leak: { color: "#ff9568", edgeColor: "#ff956800", blendMode: "overlay", opacity: 0.55 },
  window: { color: "#302235ad", edgeColor: "#30223500", blendMode: "multiply", opacity: 0.5 },
  leaf: { color: "#273b2dc7", edgeColor: "#273b2d00", blendMode: "soft-light", opacity: 0.7 },
} as const;

export function lightEffectLayer(effect: LightEffect, id: string, name?: string): EffectLayer {
  const sparkle = effect === "sparkle";
  return {
    type: "effect",
    effect,
    id,
    name,
    x: sparkle ? 0.42 : 0,
    y: sparkle ? 0.42 : 0,
    width: sparkle ? 0.16 : 1,
    height: sparkle ? 0.16 : 1,
    rotation: 0,
    scale: 1,
    visible: true,
    hidden: false,
    locked: false,
    flipX: false,
    flipY: false,
    ...presets[effect],
  };
}
