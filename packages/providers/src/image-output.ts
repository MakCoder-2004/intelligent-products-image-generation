import sharp from "sharp";
import { InvalidOutput } from "./types.ts";

export async function prepareEditPng(bytes: Buffer, size: { width: number; height: number }) {
  try {
    const source = sharp(bytes);
    const { width, height, format } = await source.metadata();
    if (!width || !height || format !== "png") throw new Error("Expected a PNG image");
    return {
      image: { bytes: await source.resize({ ...size, fit: "cover" }).png().toBuffer(), contentType: "image/png" as const },
      metadata: { nativeWidth: width, nativeHeight: height },
    };
  } catch (cause) {
    throw new InvalidOutput("The provider did not return a decodable edit PNG", { cause });
  }
}

export async function preparePortraitPng(bytes: Buffer) {
  try {
    const source = sharp(bytes);
    const { width, height, format } = await source.metadata();
    if (!width || !height || format !== "png") throw new Error("Expected a PNG image");

    const unit = Math.floor(Math.min(width / 4, height / 5));
    const outputWidth = unit * 4;
    const outputHeight = unit * 5;
    const image = await source
      .extract({
        left: Math.floor((width - outputWidth) / 2),
        top: Math.floor((height - outputHeight) / 2),
        width: outputWidth,
        height: outputHeight,
      })
      .png()
      .toBuffer();

    return {
      image: {
        bytes: width === outputWidth && height === outputHeight ? bytes : image,
        contentType: "image/png" as const,
      },
      metadata: { nativeWidth: width, nativeHeight: height },
    };
  } catch (cause) {
    throw new InvalidOutput("The provider did not return a decodable portrait PNG", { cause });
  }
}
