import sharp from "sharp";
import { expect, it } from "vitest";
import { rasterizeSceneImage } from "./image.ts";
import { sampleSticker } from "./samples.ts";

it("renders the vector at the requested pixels even when the SVG has a tiny intrinsic size", async () => {
  const size = 281;
  const actual = await rasterizeSceneImage(Buffer.from(sampleSticker(24)), {
    width: size,
    height: size,
  });
  const metadata = await sharp(actual).metadata();
  expect(metadata).toMatchObject({ format: "png", width: size, height: size });
  const expected = await sharp(Buffer.from(sampleSticker(size)))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const rendered = await sharp(actual).ensureAlpha().raw().toBuffer();
  expect(rendered).toEqual(expected);
});
