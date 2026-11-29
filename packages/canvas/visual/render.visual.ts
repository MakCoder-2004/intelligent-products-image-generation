import { readFile } from "node:fs/promises";
import { createCanvas, loadImage } from "canvas";
import { describe, expect, it } from "vitest";
import { renderPng } from "../src/node.ts";
import { readBundledFont } from "../src/font-node.ts";
import {
  canvasSamples,
  sampleFontFile,
  sampleFontKey,
  sampleSourcePng,
  sampleSticker,
  sampleStickerKey,
} from "../src/samples.ts";

async function rgba(png: Buffer, width: number, height: number) {
  const image = await loadImage(png);
  expect([image.width, image.height]).toEqual([width, height]);
  const context = createCanvas(width, height).getContext("2d");
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, height).data;
}

function compare(
  expected: Uint8ClampedArray,
  actual: Uint8ClampedArray,
  width: number,
  fromRow: number,
  toRow: number,
) {
  let different = 0;
  let totalError = 0;
  for (let p = fromRow * width * 4; p < toRow * width * 4; p += 4) {
    let maximum = 0;
    for (let channel = 0; channel < 4; channel++) {
      const delta = Math.abs(expected[p + channel] - actual[p + channel]);
      maximum = Math.max(maximum, delta);
      totalError += delta;
    }
    if (maximum > 24) different += 1;
  }
  const pixels = (toRow - fromRow) * width;
  return { different: different / pixels, mean: totalError / (4 * pixels) };
}

describe("canvas browser and Node parity", () => {
  it.each(Object.entries(canvasSamples))("%s", async (id, document) => {
    const path = new URL(`./baselines/${id}.png`, import.meta.url);
    const baseline = await readFile(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        throw new Error(
          `Browser baseline ${id}.png is missing. Run corepack pnpm test:visual:baselines with the web dev server running.`,
        );
      }
      throw error;
    });
    const { width, height } = document.size;
    const rendered = await renderPng(
      document,
      async (key) =>
        key === sampleStickerKey
          ? Buffer.from(sampleSticker(24))
          : Buffer.from(sampleSourcePng, "base64"),
      async (key) => {
        if (key !== sampleFontKey) throw new Error(`Unknown fixture font ${key}`);
        return (await readBundledFont(sampleFontFile))!;
      },
    );
    const [expected, actual] = await Promise.all([
      rgba(baseline, width, height),
      rgba(rendered, width, height),
    ]);
    const whole = compare(expected, actual, width, 0, height);
    expect(whole.different).toBeLessThan(0.025);
    expect(whole.mean).toBeLessThan(3);
    if (id === "arabic-text") {
      const heading = compare(expected, actual, width, 34, 99);
      const caption = compare(expected, actual, width, 376, 421);
      expect(heading.different).toBeLessThan(0.065);
      expect(caption.different).toBeLessThan(0.065);
    }
    if (id === "canvas-content") {
      for (const [from, to] of [
        [0.06, 0.21],
        [0.27, 0.43],
        [0.47, 0.7],
        [0.73, 0.96],
      ]) {
        const region = compare(
          expected,
          actual,
          width,
          Math.floor(height * from),
          Math.ceil(height * to),
        );
        expect(region.different).toBeLessThan(0.065);
      }
    }
  });
});
