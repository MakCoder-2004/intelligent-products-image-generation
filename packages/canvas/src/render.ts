import Konva from "konva";
import {
  isHidden,
  layerImageKey,
  neutralAdjustments,
  type CanvasDocument,
  type CanvasLayer,
  type ImageAdjustments,
} from "./schema.ts";
import { makeText } from "./text.ts";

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

function makeBaseImage(document: CanvasDocument, image: SceneImage) {
  const { width, height } = document.size;
  const { fit, adjustments } = document.baseImage;
  const ratio =
    fit === "contain"
      ? Math.min(width / image.width, height / image.height)
      : Math.max(width / image.width, height / image.height);
  const imageWidth = image.width * ratio;
  const imageHeight = image.height * ratio;
  const node = new Konva.Image({
    image: image.source,
    x: (width - imageWidth) / 2,
    y: (height - imageHeight) / 2,
    width: imageWidth,
    height: imageHeight,
    listening: false,
  });
  if (
    Object.entries(neutralAdjustments).some(
      ([key, value]) => adjustments[key as keyof ImageAdjustments] !== value,
    )
  ) {
    const visibleWidth = Math.min(width, imageWidth);
    const visibleHeight = Math.min(height, imageHeight);
    node.cache({
      x: (imageWidth - visibleWidth) / 2,
      y: (imageHeight - visibleHeight) / 2,
      width: visibleWidth,
      height: visibleHeight,
      pixelRatio: 1,
    });
    node.filters([imageFilter(adjustments)]);
  }
  return node;
}

function makeLayerContent(
  item: CanvasLayer,
  width: number,
  height: number,
  fontScale: number,
  images: SceneImages,
) {
  const config = { width, height, globalCompositeOperation: item.blendMode };
  switch (item.type) {
    case "image":
    case "logo":
    case "sticker": {
      const image = images.get(item.key);
      return image && new Konva.Image({ ...config, image: image.source });
    }
    case "text":
      return makeText(item, width, height, fontScale);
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
      const placeholder = item.placeholderKey && images.get(item.placeholderKey);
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
      return new Konva.Rect({
        ...config,
        fillRadialGradientStartPoint: { x: width / 2, y: height / 2 },
        fillRadialGradientEndPoint: { x: width / 2, y: height / 2 },
        fillRadialGradientStartRadius: 0,
        fillRadialGradientEndRadius: Math.max(width, height) / 2,
        fillRadialGradientColorStops: [0, item.color, 1, item.edgeColor],
      });
  }
}

// Each layer uses fractions of the artboard for geometry, and text size uses its width.
// Both runtimes attach this group to a single Konva layer so blend modes see the base image.
export function buildScene(document: CanvasDocument, images: SceneImages) {
  const { width, height } = document.size;
  const artboard = new Konva.Group({ clipX: 0, clipY: 0, clipWidth: width, clipHeight: height });
  const layers = new Map<string, Konva.Group>();
  artboard.add(new Konva.Rect({ width, height, fill: document.background, listening: false }));
  const base = images.get(document.baseImage.key);
  if (base) artboard.add(makeBaseImage(document, base));

  function addLayers(items: readonly CanvasLayer[], parent: Konva.Group) {
    for (const item of items) {
      if (isHidden(item)) continue;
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
  addLayers(document.layers, artboard);
  return { artboard, layers };
}
