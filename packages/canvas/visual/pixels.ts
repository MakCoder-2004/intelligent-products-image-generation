import { createCanvas, loadImage } from "@napi-rs/canvas";

export async function pngDifference(browser: Buffer, node: Buffer, width: number, height: number) {
  async function pixels(png: Buffer) {
    const image = await loadImage(png);
    if (image.width !== width || image.height !== height) {
      throw new Error(`Expected ${width}×${height}, got ${image.width}×${image.height}`);
    }
    const context = createCanvas(width, height).getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  }
  const [expected, actual] = await Promise.all([pixels(browser), pixels(node)]);
  let different = 0;
  let totalError = 0;
  for (let i = 0; i < expected.length; i += 4) {
    let maximum = 0;
    for (let channel = 0; channel < 4; channel++) {
      const delta = Math.abs(expected[i + channel] - actual[i + channel]);
      maximum = Math.max(maximum, delta);
      totalError += delta;
    }
    if (maximum > 24) different++;
  }
  return { different: different / (width * height), mean: totalError / expected.length };
}
