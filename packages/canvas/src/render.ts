import Konva from "konva";
import { baseImageGeometry } from "./base-image.ts";
import { makeEffect } from "./effects.ts";
import {
  isHidden,
  layerImageKey,
  neutralAdjustments,
  type CanvasDocument,
  type CanvasLayer,
  type CanvasSnapshot,
  type ImageAdjustments,
} from "./schema.ts";
import { makeText } from "./text.ts";
export { fitTextToBox } from "./text.ts";

export type SceneImage = { source: CanvasImageSource; width: number; height: number };
export type SceneImages = ReadonlyMap<string, SceneImage>;
export type RasterSize = { width: number; height: number };

export function sceneImageSizes(document: CanvasDocument, outputScale = 1) {
  const dimensions = new Map<string, RasterSize>([[document.baseImage.key, document.size]]);
  function visit(items: readonly CanvasLayer[], scale: number) {
    for (const item of items) {
      if (isHidden(item)) continue;
      const factor = scale * item.scale;
      if (item.type === "group") visit(item.children, factor);
      const key = layerImageKey(item);
      if (!key) continue;
      const previous = dimensions.get(key);
      dimensions.set(key, {
        width: Math.max(previous?.width ?? 0, Math.ceil(item.width * document.size.width * factor)),
        height: Math.max(
          previous?.height ?? 0,
          Math.ceil(item.height * document.size.height * factor),
        ),
      });
    }
  }
  visit(document.layers, outputScale);
  return dimensions;
}

export async function loadSceneImages(
  document: CanvasDocument,
  load: (key: string, size: RasterSize) => Promise<SceneImage>,
  outputScale = 1,
): Promise<SceneImages> {
  const entries = await Promise.all(
    [...sceneImageSizes(document, outputScale)].map(
      async ([key, size]) => [key, await load(key, size)] as const,
    ),
  );
  return new Map(entries);
}

function imageFilter(settings: ImageAdjustments) {
  const exposure = 2 ** (settings.exposure / 100);
  const contrast = 1 + settings.contrast / 100;
  const saturation = 1 + settings.saturation / 100;
  const brightness = settings.brightness * 1.28;
  const warmth = settings.warmth * 0.48;
  const shadows = settings.shadows / 100;
  const highlights = settings.highlights / 100;
  const vignette = settings.vignette / 100;

  return ({ width, height, data }: ImageData) => {
    for (let offset = 0; offset < data.length; offset += 4) {
      const luminance =
        data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722;
      const tone = luminance / 255;
      const light = 128 * (shadows * (1 - tone) ** 2 + highlights * tone ** 2);
      const pixel = offset / 4;
      const x = ((pixel % width) + 0.5) / width - 0.5;
      const y = (Math.floor(pixel / width) + 0.5) / height - 0.5;
      const shade = 1 - vignette * Math.max(0, (x * x + y * y - 0.05) * 2);
      for (let channel = 0; channel < 3; channel += 1) {
        const value = luminance + (data[offset + channel] - luminance) * saturation;
        const balanced = (value * exposure + brightness + light - 128) * contrast + 128;
        data[offset + channel] = (balanced + warmth * (1 - channel)) * shade;
      }
    }
  };
}

function makeBaseImage(document: CanvasDocument, image: SceneImage, blurred = false) {
  const { width, height } = document.size;
  const base = blurred
    ? { ...document.baseImage, fit: "cover" as const, zoom: 1, offsetX: 0, offsetY: 0 }
    : document.baseImage;
  const { adjustments, rotation, flipX, flipY } = base;
  const geometry = baseImageGeometry(document.size, image, base);
  const node = new Konva.Image({
    ...geometry,
    image: image.source,
    offsetX: geometry.width / 2,
    offsetY: geometry.height / 2,
    rotation,
    scaleX: flipX ? -1 : 1,
    scaleY: flipY ? -1 : 1,
    listening: false,
  });
  const adjusted = (Object.keys(neutralAdjustments) as (keyof ImageAdjustments)[])
    .some((key) => adjustments[key] !== neutralAdjustments[key]);
  if (adjusted || blurred) {
    // Quarter turns keep the visible portion axis-aligned in source coordinates.
    const inverse = node.getTransform().copy().invert();
    const a = inverse.point({ x: 0, y: 0 });
    const b = inverse.point({ x: width, y: height });
    const x = Math.max(0, Math.min(a.x, b.x));
    const y = Math.max(0, Math.min(a.y, b.y));
    const visibleWidth = Math.min(geometry.width, Math.max(a.x, b.x)) - x;
    const visibleHeight = Math.min(geometry.height, Math.max(a.y, b.y)) - y;
    if (visibleWidth > 0 && visibleHeight > 0) {
      node.cache({ x, y, width: visibleWidth, height: visibleHeight, pixelRatio: blurred ? 0.25 : 1 });
      node.blurRadius(Math.max(2, Math.round(Math.min(width, height) * 0.012)));
      node.filters([...(adjusted ? [imageFilter(adjustments)] : []), ...(blurred ? [Konva.Filters.Blur] : [])]);
    }
  }
  return node;
}

function makeLayerContent(
  item: CanvasLayer,
  width: number,
  height: number,
  fontScale: number,
  images?: SceneImages,
) {
  const config = { width, height, globalCompositeOperation: item.blendMode };
  switch (item.type) {
    case "image":
    case "logo":
    case "sticker": {
      if (!images) return new Konva.Rect(config);
      const image = images.get(item.key);
      return image && new Konva.Image({ ...config, image: image.source });
    }
    case "text":
      return makeText(item, width, height, fontScale, !images);
    case "shape": {
      const paint = {
        fill: item.color,
        stroke: item.strokeWidth ? item.stroke : undefined,
        strokeWidth: item.strokeWidth * fontScale,
        globalCompositeOperation: item.blendMode,
      };
      if (item.shape === "circle") {
        return new Konva.Circle({
          ...paint,
          x: width / 2,
          y: height / 2,
          radius: Math.min(width, height) / 2,
        });
      }
      if (item.shape === "ellipse") {
        return new Konva.Ellipse({
          ...paint,
          x: width / 2,
          y: height / 2,
          radiusX: width / 2,
          radiusY: height / 2,
        });
      }
      if (item.shape === "line") {
        return new Konva.Line({
          ...paint,
          points: [0, height / 2, width, height / 2],
          lineCap: "round",
          hitStrokeWidth: Math.max(height, paint.strokeWidth),
        });
      }
      const rect = new Konva.Rect({
        ...config,
        ...paint,
        cornerRadius: Math.min(width / 2, height / 2, item.radius * fontScale),
      });
      const placeholder = item.placeholderKey && images?.get(item.placeholderKey);
      if (item.shape !== "frame" || !placeholder) return rect;
      const frame = new Konva.Group();
      frame.add(
        new Konva.Image({
          ...config,
          fill: item.color,
          image: placeholder.source,
          cornerRadius: rect.cornerRadius(),
        }),
        rect.fillEnabled(false),
      );
      return frame;
    }
    case "effect":
      return makeEffect(item, width, height);
  }
}

// Each layer uses fractions of the artboard for geometry, and text size uses its width.
// Both runtimes attach this group to a single Konva layer so blend modes see the base image.
export function buildScene(document: CanvasDocument, images: SceneImages) {
  const { width, height } = document.size;
  const artboard = new Konva.Group({
    name: "canvas-artboard", clipX: 0, clipY: 0, clipWidth: width, clipHeight: height,
  });
  artboard.add(new Konva.Rect({ width, height, fill: document.background, listening: false }));
  const base = images.get(document.baseImage.key);
  if (base) {
    if (document.baseImage.resizeMode === "blur") artboard.add(makeBaseImage(document, base, true));
    artboard.add(makeBaseImage(document, base));
  }

  return { artboard, layers: addLayerNodes(document, artboard, images) };
}

function addLayerNodes(
  { size: { width, height }, layers: items }: CanvasSnapshot,
  artboard: Konva.Group,
  images?: SceneImages,
) {
  const layers = new Map<string, Konva.Group>();
  function addLayers(items: readonly CanvasLayer[], parent: Konva.Group) {
    for (const item of items) {
      if (isHidden(item) || (!images && (item.type === "effect" || item.opacity === 0))) continue;
      const node = new Konva.Group({
        x: item.x * width,
        y: item.y * height,
        scaleX: item.scale * (item.flipX ? -1 : 1),
        scaleY: item.scale * (item.flipY ? -1 : 1),
        rotation: item.rotation,
        opacity: item.opacity,
        listening: !item.locked,
      });
      if (item.type === "group") {
        addLayers(item.children, node);
      } else {
        const content = makeLayerContent(
          item,
          item.width * width,
          item.height * height,
          width,
          images,
        );
        if (!content) continue;
        node.add(content);
      }
      parent.add(node);
      layers.set(item.id, node);
    }
  }
  addLayers(items, artboard);
  return layers;
}

export function renderedLayerBounds(snapshot: CanvasSnapshot) {
  const artboard = new Konva.Group();
  const nodes = addLayerNodes(snapshot, artboard);
  try {
    return new Map([...nodes].map(([id, node]) => [
      id,
      node.getClientRect({ relativeTo: artboard, _forDrawing: true }),
    ]));
  } finally {
    artboard.destroy();
  }
}
