import type { CanvasDocument, CanvasSize } from "./schema.ts";

export function baseImageGeometry(
  size: CanvasSize,
  source: CanvasSize,
  base: CanvasDocument["baseImage"],
) {
  const { crop, rotation, zoom, offsetX, offsetY } = base;
  const width = source.width * crop.width;
  const height = source.height * crop.height;
  const sideways = rotation === 90 || rotation === 270;
  const availableX = size.width / (sideways ? height : width);
  const availableY = size.height / (sideways ? width : height);
  const ratio =
    (base.fit === "contain" ? Math.min(availableX, availableY) : Math.max(availableX, availableY)) *
    zoom;
  const renderedWidth = width * ratio;
  const renderedHeight = height * ratio;
  const clampOffset = (offset: number, overhang: number) => {
    const limit = Math.max(0, overhang / 2);
    return Math.max(-limit, Math.min(limit, offset));
  };
  const dx = offsetX * size.width;
  const dy = offsetY * size.height;
  return {
    x: size.width / 2 + (base.fit === "cover"
      ? clampOffset(dx, (sideways ? renderedHeight : renderedWidth) - size.width)
      : dx),
    y: size.height / 2 + (base.fit === "cover"
      ? clampOffset(dy, (sideways ? renderedWidth : renderedHeight) - size.height)
      : dy),
    width: renderedWidth,
    height: renderedHeight,
    crop: { x: crop.x * source.width, y: crop.y * source.height, width, height },
  };
}
