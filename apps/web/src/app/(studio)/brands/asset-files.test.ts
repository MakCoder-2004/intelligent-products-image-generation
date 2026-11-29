import sharp from "sharp";
import { expect, it } from "vitest";
import { readBrandAsset } from "./asset-files";

it("rejects a PNG with a readable header and truncated pixel data", async () => {
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#123456" },
  })
    .png()
    .toBuffer();
  const truncated = png.subarray(0, png.indexOf("IDAT") + 6);
  expect((await sharp(truncated).metadata()).format).toBe("png");
  expect(
    await readBrandAsset("logo", new File([new Uint8Array(truncated)], "broken.png")),
  ).toBeUndefined();
  expect(await readBrandAsset("logo", new File([new Uint8Array(png)], "logo.png"))).toMatchObject({
    contentType: "image/png",
  });
});

it.each([
  { extension: "ttf", signature: "\x00\x01\x00\x00", size: 12 },
  { extension: "otf", signature: "OTTO", size: 12 },
  { extension: "woff", signature: "wOFF", size: 44 },
  { extension: "woff2", signature: "wOF2", size: 48 },
])(
  "rejects a $extension font with a missing table directory",
  async ({ extension, signature, size }) => {
    const header = Buffer.alloc(size);
    header.write(signature, 0, "latin1");
    if (size === 12) {
      header.writeUInt16BE(1, 4);
    } else {
      header.writeUInt32BE(0x00010000, 4);
      header.writeUInt32BE(size, 8);
      header.writeUInt16BE(1, 12);
      header.writeUInt32BE(32, 16);
      if (extension === "woff2") header.writeUInt32BE(1, 20);
    }
    const file = new File([new Uint8Array(header)], `broken.${extension}`);
    expect(await readBrandAsset("font", file)).toBeUndefined();
  },
);
