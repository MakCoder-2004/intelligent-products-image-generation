import Konva from "konva";
import { canvasFontStack } from "./fonts.ts";
import type { TextLayer } from "./schema.ts";
import { bendText } from "./text-curve.ts";
import { visualSegments } from "./text-segments.ts";

const physicalAlignment = (item: TextLayer) => {
  if (item.align === "center") return "center";
  return (item.align === "start") === (item.direction === "ltr") ? "left" : "right";
};

export function makeText(item: TextLayer, width: number, height: number, fontScale: number) {
  const size = item.fontSize * fontScale;
  const align = physicalAlignment(item);
  const angle = ((item.gradient?.angle ?? 0) * Math.PI) / 180;
  const projection = Math.abs(Math.cos(angle) * width) + Math.abs(Math.sin(angle) * height);
  const gradientStart = {
    x: (width - projection * Math.cos(angle)) / 2,
    y: (height - projection * Math.sin(angle)) / 2,
  };
  const gradientEnd = { x: width - gradientStart.x, y: height - gradientStart.y };
  const stops = item.gradient?.stops.slice().sort((a, b) => a.offset - b.offset);
  const config = {
    width,
    height,
    globalCompositeOperation: item.blendMode,
    fontFamily: canvasFontStack(item),
    fontSize: size,
    fontStyle: item.weight,
    fill: item.color,
    stroke: item.outline?.color,
    strokeWidth: (item.outline?.width ?? 0) * fontScale,
    fillAfterStrokeEnabled: true,
    shadowColor: item.shadow?.color,
    shadowOffsetX: (item.shadow?.x ?? 0) * fontScale,
    shadowOffsetY: (item.shadow?.y ?? 0) * fontScale,
    shadowBlur: (item.shadow?.blur ?? 0) * fontScale,
    shadowOpacity: item.shadow?.opacity ?? 0,
    shadowEnabled: item.shadow !== null,
  };
  if (!item.curve.angle && !item.letterSpacing) {
    return new Konva.Text({
      ...config,
      ...(stops && {
        fillPriority: "linear-gradient",
        fillLinearGradientStartPoint: gradientStart,
        fillLinearGradientEndPoint: gradientEnd,
        fillLinearGradientColorStops: stops.flatMap(({ offset, color }) => [offset, color]),
      }),
      text: item.text,
      direction: item.direction,
      align,
      lineHeight: item.lineHeight,
    });
  }

  const font = `${item.weight} ${size}px ${config.fontFamily}`;
  const gap = item.letterSpacing * fontScale;
  const arc = (item.curve.angle * Math.PI) / 180;
  const gradient =
    stops &&
    ((ctx: CanvasRenderingContext2D) => {
      const fill = ctx.createLinearGradient(
        gradientStart.x,
        gradientStart.y,
        gradientEnd.x,
        gradientEnd.y,
      );
      for (const { offset, color } of stops) fill.addColorStop(offset, color);
      return fill;
    });

  function configure(ctx: CanvasRenderingContext2D) {
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = item.color;
    ctx.strokeStyle = item.outline?.color ?? item.color;
    ctx.lineWidth = config.strokeWidth || 1;
    ctx.lineJoin = "round";
  }

  function measure(ctx: CanvasRenderingContext2D, line: string) {
    let length = 0;
    const parts = visualSegments(line, item.direction, item.letterSpacing).map((part) => {
      ctx.direction = part.direction;
      const metrics = ctx.measureText(part.text);
      const x = length;
      length += metrics.width + gap;
      return { ...part, x, metrics };
    });
    return { parts, length: parts.length ? length - gap : 0 };
  }

  let curvedLines: ReturnType<typeof bendText>[] | undefined;
  return new Konva.Shape({
    ...config,
    hitFunc(context, shape) {
      context.beginPath();
      context.rect(0, 0, width, height);
      context.closePath();
      context.fillStrokeShape(shape);
    },
    sceneFunc(context) {
      const ctx = context._context;
      if (curvedLines) {
        for (const { image, x, y, width, height } of curvedLines)
          ctx.drawImage(image, x, y, width, height);
        return;
      }

      ctx.save();
      configure(ctx);
      const lines = item.text.split(/\r?\n/u).flatMap((paragraph) => {
        if (arc) return [paragraph];
        const wrapped: string[] = [];
        let line = "";
        for (const token of paragraph.match(/\S+\s*|\s+/gu) ?? []) {
          const candidate = line + token;
          if (line && measure(ctx, candidate.trimEnd()).length > width) {
            wrapped.push(line.trimEnd());
            line = token.trimStart();
          } else line = candidate;
        }
        return [...wrapped, line.trimEnd()];
      });
      if (arc) curvedLines = [];
      lines.forEach((line, index) => {
        if (!line.trim()) return;
        const { parts, length } = measure(ctx, line);
        if (!parts.length) return;
        const baseline = (index + 0.5) * size * item.lineHeight;
        if (!arc && baseline > height) return;
        const start =
          align === "left" ? 0 : align === "right" ? width - length : (width - length) / 2;

        const paint = (surface: CanvasRenderingContext2D, mode: "fill" | "stroke") => {
          for (const { text, direction, x } of parts) {
            surface.direction = direction;
            if (mode === "stroke") surface.strokeText(text, start + x, baseline);
            else surface.fillText(text, start + x, baseline);
          }
        };

        if (!arc) {
          ctx.fillStyle = gradient?.(ctx) ?? item.color;
          if (config.strokeWidth) paint(ctx, "stroke");
          paint(ctx, "fill");
          return;
        }

        const pad = config.strokeWidth + 2;
        const left = Math.floor(
          Math.min(...parts.map(({ x, metrics }) => start + x - metrics.actualBoundingBoxLeft)) -
            pad,
        );
        const right = Math.ceil(
          Math.max(...parts.map(({ x, metrics }) => start + x + metrics.actualBoundingBoxRight)) +
            pad,
        );
        const top = Math.floor(
          baseline - Math.max(...parts.map(({ metrics }) => metrics.actualBoundingBoxAscent)) - pad,
        );
        const bottom = Math.ceil(
          baseline +
            Math.max(...parts.map(({ metrics }) => metrics.actualBoundingBoxDescent)) +
            pad,
        );
        const center = (left + right) / 2;
        const radius = Math.max(item.curve.radius * fontScale, (right - left) / Math.abs(arc));
        const curved = bendText(
          { left, right, top, bottom },
          center,
          radius,
          Math.sign(arc),
          (surface, mode) => {
            configure(surface);
            paint(surface, mode);
          },
          gradient,
          config.strokeWidth > 0,
        );
        curvedLines!.push(curved);
        ctx.drawImage(curved.image, curved.x, curved.y, curved.width, curved.height);
      });
      ctx.restore();
    },
  });
}
