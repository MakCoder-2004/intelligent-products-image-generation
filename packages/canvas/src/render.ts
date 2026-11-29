import Konva from "konva";
import {
  imageKeys,
  neutralAdjustments,
  type CanvasDocument,
  type CanvasLayer,
  type ImageAdjustments,
} from "./schema.ts";

export type SceneImage = { source: CanvasImageSource; width: number; height: number };
export type SceneImages = ReadonlyMap<string, SceneImage>;

export async function loadSceneImages(
  document: CanvasDocument,
  load: (key: string) => Promise<SceneImage>,
): Promise<SceneImages> {
  const entries = await Promise.all(
    imageKeys(document).map(async (key) => [key, await load(key)] as const),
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
    case "text": {
      const align = {
        start: item.direction === "rtl" ? "right" : "left",
        end: item.direction === "rtl" ? "left" : "right",
        center: "center",
      };
      return new Konva.Text({
        ...config,
        text: item.text,
        direction: item.direction,
        fontFamily: item.fontFamily,
        fontSize: item.fontSize * fontScale,
        fontStyle: item.weight,
        align: align[item.align],
        fill: item.color,
        lineHeight: 1.2,
      });
    }
    case "shape":
      return item.shape === "ellipse"
        ? new Konva.Ellipse({
            globalCompositeOperation: item.blendMode,
            x: width / 2,
            y: height / 2,
            radiusX: width / 2,
            radiusY: height / 2,
            fill: item.color,
          })
        : new Konva.Rect({ ...config, fill: item.color });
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

  for (const item of document.layers) {
    if (!item.visible) continue;
    const node = new Konva.Group({
      x: item.x * width,
      y: item.y * height,
      rotation: item.rotation,
      opacity: item.opacity,
      listening: !item.locked,
    });
    const content = makeLayerContent(item, item.width * width, item.height * height, width, images);
    if (!content) continue;
    node.add(content);
    artboard.add(node);
    layers.set(item.id, node);
  }
  return { artboard, layers };
}
