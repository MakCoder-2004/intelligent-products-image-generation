import sharp from "sharp";
import { readBundledFont } from "@ipig/canvas/font-node";
import { sampleFontFile } from "@ipig/canvas/samples";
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

it("rejects a well-formed table directory containing only an empty name table", async () => {
  const font = new Uint8Array(28);
  const view = new DataView(font.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, 1);
  font.set(new TextEncoder().encode("name"), 12);
  view.setUint32(20, 28);
  expect(await readBrandAsset("font", new File([font], "empty.ttf"))).toBeUndefined();
});

it("accepts a compressed Arabic font the canvas renderer can register", async () => {
  const bytes = await readBundledFont(sampleFontFile);
  expect(bytes).toBeDefined();
  const file = new File([new Uint8Array(bytes!)], "Arabic brand.woff2", { type: "font/woff2" });
  expect(await readBrandAsset("font", file)).toMatchObject({
    family: "Arabic brand",
    contentType: "font/woff2",
  });
});
