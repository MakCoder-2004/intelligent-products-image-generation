"use client";

import { baseImageGeometry } from "@ipig/canvas/base-image";
import type { CanvasDocument } from "@ipig/canvas/schema";
import { useEffect, useState } from "react";
import { loadCanvasImage } from "./asset-types";

type Sample = { brightness: number; activity: number };
type Box = { x: number; y: number; width: number; height: number };
export type PosterPhoto = (box: Box) => Sample;

export function usePosterPhoto(source: string | undefined, document: CanvasDocument) {
  const { baseImage, background, size } = document;
  const [result, setResult] = useState<{
    source: string; baseImage: typeof baseImage; size: typeof size; background: string; sample?: PosterPhoto;
  }>();
  useEffect(() => {
    if (!source) return;
    let active = true;
    void loadCanvasImage(source).then((image) => {
      if (!active) return;
      const canvas = window.document.createElement("canvas");
      const ratio = 96 / Math.max(size.width, size.height);
      const width = Math.max(1, Math.round(size.width * ratio));
      const height = Math.max(1, Math.round(size.height * ratio));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        setResult({ source, baseImage, size, background });
        return;
      }
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
      const frame = baseImageGeometry({ width, height }, image, baseImage);
      context.translate(frame.x, frame.y);
      context.rotate((baseImage.rotation * Math.PI) / 180);
      context.scale(baseImage.flipX ? -1 : 1, baseImage.flipY ? -1 : 1);
      const { crop } = frame;
      context.drawImage(image.source, crop.x, crop.y, crop.width, crop.height,
        -frame.width / 2, -frame.height / 2, frame.width, frame.height);
      const { data } = context.getImageData(0, 0, width, height);
      const pixels = new Float32Array(width * height);
      for (let index = 0; index < pixels.length; index++) {
        const rgb = index * 4;
        pixels[index] = (0.2126 * data[rgb] + 0.7152 * data[rgb + 1] + 0.0722 * data[rgb + 2]) / 255;
      }
      setResult({ source, baseImage, size, background, sample: (box) => sampleArea(pixels, width, height, box) });
    }).catch(() => {
      if (active) setResult({ source, baseImage, size, background });
    });
    return () => { active = false; };
  }, [source, baseImage, background, size]);

  return result && result.source === source && result.baseImage === baseImage &&
    result.size === size && result.background === background ? result : undefined;
}

function sampleArea(pixels: Float32Array, width: number, height: number, box: Box): Sample {
  const left = Math.min(width - 1, Math.max(0, Math.floor(box.x * width)));
  const right = Math.min(width, Math.max(left + 1, Math.ceil((box.x + box.width) * width)));
  const top = Math.min(height - 1, Math.max(0, Math.floor(box.y * height)));
  const bottom = Math.min(height, Math.max(top + 1, Math.ceil((box.y + box.height) * height)));
  const count = (right - left) * (bottom - top);
  let total = 0;
  let squares = 0;
  let transitions = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const index = y * width + x;
      const value = pixels[index];
      total += value;
      squares += value ** 2;
      if (x > left) transitions += Math.abs(value - pixels[index - 1]);
      if (y > top) transitions += Math.abs(value - pixels[index - width]);
    }
  }
  const brightness = total / count;
  const spread = Math.sqrt(Math.max(0, squares / count - brightness ** 2));
  return { brightness, activity: spread + 2 * transitions / count };
}
