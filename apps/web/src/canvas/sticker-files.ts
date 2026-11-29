import { SaxesParser } from "saxes";
import sharp from "sharp";
import { z } from "zod";
import { maxAssetBytes } from "../app/(studio)/brands/asset-files-shared";
import { readBrandAsset } from "../app/(studio)/brands/asset-files";

const svgNamespace = "http://www.w3.org/2000/svg";
const xlinkNamespace = "http://www.w3.org/1999/xlink";
const elements = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "defs",
  "symbol",
  "use",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "title",
  "desc",
  "style",
  "text",
  "tspan",
  "image",
]);
const reference = /^#[\w.-]+$/u;
const localUrl = /url\(\s*(["']?)#[\w.-]+\1\s*\)/giu;

function safeCss(value: string) {
  const css = value.replace(/\/\*[\s\S]*?\*\//gu, "");
  return !/[\\@]|\/\*/u.test(css) &&
    !/\b(?:url|expression)\s*\(|(?:https?|data|file|javascript):|^\/\//iu.test(
      css.replace(localUrl, "").trim(),
    );
}

export function isSafeStickerSvg(bytes: Uint8Array) {
  try {
    const parser = new SaxesParser({ xmlns: true });
    let valid = true;
    let root = false;
    let stylesheet: string | undefined;
    const collectCss = (text: string) => {
      if (stylesheet !== undefined) stylesheet += text;
    };
    parser.on("text", collectCss);
    parser.on("cdata", collectCss);
    parser.on("closetag", (tag) => {
      if (tag.local !== "style" || stylesheet === undefined) return;
      if (!safeCss(stylesheet)) valid = false;
      stylesheet = undefined;
    });
    parser.on("doctype", () => {
      valid = false;
    });
    parser.on("processinginstruction", () => {
      valid = false;
    });
    parser.on("opentag", (tag) => {
      if (stylesheet !== undefined) valid = false;
      if (tag.local === "style") stylesheet = "";
      if (!root) {
        root = true;
        if (tag.local !== "svg") valid = false;
      }
      if (tag.uri !== svgNamespace || !elements.has(tag.local)) valid = false;
      for (const attr of Object.values(tag.attributes)) {
        if (attr.uri === "http://www.w3.org/2000/xmlns/") continue;
        const value = attr.value.trim();
        if (
          /^on/iu.test(attr.local) ||
          attr.name === "xml:base" ||
          (attr.uri &&
            attr.uri !== xlinkNamespace &&
            attr.uri !== "http://www.w3.org/XML/1998/namespace") ||
          (attr.local === "href" && !reference.test(value)) ||
          !safeCss(value)
        )
          valid = false;
      }
    });
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).close();
    return root && valid;
  } catch {
    return false;
  }
}

export async function imageAssetSize(bytes: Uint8Array, contentType: string) {
  if (contentType === "image/svg+xml" && !isSafeStickerSvg(bytes)) return;
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: 32_000_000 });
    const { width, height } = await image.metadata();
    if (!width || !height) return;
    await image.resize({ width: 64, height: 64, fit: "inside" }).png().toBuffer();
    return { width, height };
  } catch {
    return undefined;
  }
}

export const stickerFile = z.file().min(1).max(maxAssetBytes);
export const readSticker = async (file: File) => {
  const data = await readBrandAsset("logo", file);
  if (!data) return;
  const size = await imageAssetSize(data.bytes, data.contentType);
  if (size) return { ...data, ...size };
};
