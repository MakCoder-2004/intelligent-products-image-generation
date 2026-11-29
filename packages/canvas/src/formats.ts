import { layerLayout, type Bounds } from "./layout.ts";
import {
  canvasFormatId,
  type CanvasDocument,
  type CanvasSnapshot,
  type CanvasSize,
  type ResizeMode,
} from "./schema.ts";

export const canvasFormats = [
  { width: 1080, height: 1350 },
  { width: 1080, height: 1080 },
  { width: 1080, height: 1920 },
] as const;

export function safeArea(size: CanvasSize): Bounds {
  const tall = size.width / size.height <= 9 / 16;
  const margin = size.width >= size.height ? 0.06 : 0.08;
  const x = size.width * (tall ? 0.06 : margin);
  const y = size.height * (tall ? 0.14 : margin);
  return {
    x,
    y,
    width: size.width - 2 * x,
    height: size.height - y - size.height * (tall ? 0.2 : margin),
  };
}

export function canvasSnapshot(document: CanvasDocument): CanvasSnapshot {
  const { size, background, baseImage, layers } = document;
  return { size, background, baseImage, layers };
}

export function availableFormats(document: CanvasDocument) {
  return [canvasSnapshot(document), ...document.formats];
}

export function switchCanvasFormat(
  document: CanvasDocument,
  target: CanvasSnapshot,
): CanvasDocument {
  const targetId = canvasFormatId(target.size);
  return {
    ...target,
    version: document.version,
    formats: availableFormats(document).filter(({ size }) => canvasFormatId(size) !== targetId),
  };
}

function contains(outer: Bounds, inner: Bounds) {
  const epsilon = 1e-6;
  return inner.x >= outer.x - epsilon &&
    inner.y >= outer.y - epsilon &&
    inner.x + inner.width <= outer.x + outer.width + epsilon &&
    inner.y + inner.height <= outer.y + outer.height + epsilon;
}

// Keep edge margins or fractional centers within the chosen frame.
function reflowDelta(
  start: number,
  span: number,
  from: number,
  to: number,
  scale: number,
  anchor: boolean,
) {
  const end = from - start - span;
  if (anchor && Math.min(start, end) <= from * 0.2) {
    return start <= end ? 0 : to - end * scale - (start + span) * scale;
  }
  return (start + span / 2) * (to / from - scale);
}

export function resizeCanvas(
  document: CanvasDocument,
  size: CanvasSize,
  mode: ResizeMode,
  background: string,
) {
  const from = document.size;
  const factor = Math.min(size.width / from.width, size.height / from.height);
  const layout = layerLayout(document.layers, from);
  const xScale = (from.width * factor) / size.width;
  const yScale = (from.height * factor) / size.height;
  const sourceSafe = safeArea(from);
  const targetSafe = safeArea(size);
  const clamp = (value: number) => Math.max(-4, Math.min(4, value));
  const layers = document.layers.map((item) => {
    const box = layout.get(item.id)?.box;
    const safe = box && (item.type === "text" || item.type === "logo") && contains(sourceSafe, box);
    const source = safe ? sourceSafe : { x: 0, y: 0, ...from };
    const target = safe ? targetSafe : { x: 0, y: 0, ...size };
    const anchor = item.type === "text" || item.type === "logo" || item.type === "group";
    const x = box ? target.x - source.x * factor +
      reflowDelta(box.x - source.x, box.width, source.width, target.width, factor, anchor) : 0;
    const y = box ? target.y - source.y * factor +
      reflowDelta(box.y - source.y, box.height, source.height, target.height, factor, anchor) : 0;
    // Group children are expressed in the same artboard fractions as their parent.
    function resizeGeometry(layer: typeof item, nested = false): typeof item {
      const geometry = {
        ...layer,
        x: clamp(layer.x * xScale + (nested ? 0 : x / size.width)),
        y: clamp(layer.y * yScale + (nested ? 0 : y / size.height)),
        width: layer.width * xScale,
        height: layer.height * yScale,
      };
      if (geometry.type === "group") {
        return {
          ...geometry,
          children: geometry.children.map((child) => resizeGeometry(child, true)),
        };
      }
      if (geometry.type === "text") {
        return {
          ...geometry,
          fontSize: geometry.fontSize * xScale,
          letterSpacing: geometry.letterSpacing * xScale,
          shadow: geometry.shadow && {
            ...geometry.shadow,
            x: geometry.shadow.x * xScale,
            y: geometry.shadow.y * xScale,
            blur: geometry.shadow.blur * xScale,
          },
          outline: geometry.outline && {
            ...geometry.outline,
            width: geometry.outline.width * xScale,
          },
          curve: { ...geometry.curve, radius: Math.max(0.01, geometry.curve.radius * xScale) },
        };
      }
      if (geometry.type === "shape") {
        return {
          ...geometry,
          strokeWidth: geometry.strokeWidth * xScale,
          radius: geometry.radius * xScale,
        };
      }
      return geometry;
    }
    return resizeGeometry(item);
  });

  return switchCanvasFormat(document, {
    size,
    background,
    baseImage: {
      ...document.baseImage,
      fit: mode === "crop" ? "cover" : "contain",
      resizeMode: mode,
      ...(mode === "color" || mode === "blur" ? { zoom: 1, offsetX: 0, offsetY: 0 } : {}),
    },
    layers,
  });
}
