import { canRegisterFont } from "@ipig/canvas/font-node";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import { z } from "zod";
import { maxAssetBytes } from "./asset-files-shared";
import { isSfnt, isWoff, isWoff2 } from "./font-files";

export const assetKindSchema = z.enum(["logo", "font"]);
const formatByExtension = {
  ".png": { kind: "logo", mime: "image/png", types: ["image/png"] },
  ".svg": { kind: "logo", mime: "image/svg+xml", types: ["image/svg+xml"] },
  ".ttf": {
    kind: "font",
    mime: "font/ttf",
    types: [
      "font/ttf",
      "font/sfnt",
      "application/x-font-ttf",
      "application/x-font-truetype",
      "application/font-sfnt",
    ],
  },
  ".otf": {
    kind: "font",
    mime: "font/otf",
    types: [
      "font/otf",
      "font/sfnt",
      "application/vnd.ms-opentype",
      "application/x-font-opentype",
      "application/font-sfnt",
    ],
  },
  ".woff": {
    kind: "font",
    mime: "font/woff",
    types: ["font/woff", "application/font-woff", "application/x-font-woff"],
  },
  ".woff2": { kind: "font", mime: "font/woff2", types: ["font/woff2", "application/font-woff2"] },
} as const;

const filenameSchema = z
  .string()
  .min(1)
  .max(180)
  .regex(
    // eslint-disable-next-line no-control-regex -- Control characters are invalid in asset names.
    /^[^/\\\x00-\x1f\x7f]+$/,
  );
const fileSchema = z.file().min(1).max(maxAssetBytes);

function isStaticSvg(bytes: Uint8Array) {
  try {
    const parser = new SaxesParser({ xmlns: true });
    let valid = true;
    let root = false;
    parser.on("doctype", () => {
      valid = false;
    });
    parser.on("processinginstruction", () => {
      valid = false;
    });
    parser.on("opentag", (tag) => {
      if (!root) {
        root = true;
        if (tag.local !== "svg" || tag.uri !== "http://www.w3.org/2000/svg") valid = false;
      }
      if (
        tag.uri !== "http://www.w3.org/2000/svg" ||
        /^(script|foreignObject|animate.*|set|discard)$/i.test(tag.local)
      )
        valid = false;
      for (const attr of Object.values(tag.attributes)) {
        if (
          /^on/i.test(attr.local) ||
          attr.name === "xml:base" ||
          (attr.local === "href" && !attr.value.trim().startsWith("#"))
        )
          valid = false;
      }
    });
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).close();
    return valid && root;
  } catch {
    return false;
  }
}

// The empty IEND chunk includes its length, name and CRC. Some decoders accept it missing.
const pngEnd = Buffer.from("0000000049454e44ae426082", "hex");

async function isPng(bytes: Buffer) {
  if (!bytes.subarray(-pngEnd.length).equals(pngEnd)) return false;
  try {
    const image = sharp(bytes, { failOn: "warning" });
    if ((await image.metadata()).format !== "png") return false;
    await image.stats();
    return true;
  } catch {
    return false;
  }
}

export async function readBrandAsset(kind: z.infer<typeof assetKindSchema>, input: unknown) {
  const parsed = fileSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const file = parsed.data;
  if (!filenameSchema.safeParse(file.name).success) return undefined;
  const dot = file.name.lastIndexOf(".");
  if (dot < 1) return undefined;
  const extension = file.name.slice(dot).toLowerCase();
  if (!Object.hasOwn(formatByExtension, extension)) return undefined;
  const format = formatByExtension[extension as keyof typeof formatByExtension];
  const mimeTypes: readonly string[] = format.types;
  if (
    format.kind !== kind ||
    (file.type && file.type !== "application/octet-stream" && !mimeTypes.includes(file.type))
  )
    return undefined;

  const bytes = Buffer.from(await file.arrayBuffer());
  const validate = {
    ".png": isPng,
    ".svg": isStaticSvg,
    ".ttf": (data: Buffer) => isSfnt(data, ["\x00\x01\x00\x00", "true"]),
    ".otf": (data: Buffer) => isSfnt(data, ["OTTO"]),
    ".woff": isWoff,
    ".woff2": isWoff2,
  }[extension as keyof typeof formatByExtension];
  const valid = (await validate(bytes)) && (kind !== "font" || (await canRegisterFont(bytes)));
  return valid
    ? { bytes, name: file.name, family: file.name.slice(0, dot), contentType: format.mime }
    : undefined;
}
