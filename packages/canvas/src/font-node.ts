import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import { bundledFaces, customFontAlias, documentFonts } from "./fonts.ts";
import type { CanvasDocument } from "./schema.ts";

const localRequire = createRequire(import.meta.url);

const engine = () => localRequire("@napi-rs/canvas") as typeof import("@napi-rs/canvas");
export const loadNodeImage = (bytes: Buffer) => engine().loadImage(bytes);

function registerBytes(bytes: Buffer, family: string) {
  const key = engine().GlobalFonts.register(bytes, family);
  if (!key) throw new Error("Could not register font " + family);
  return key;
}

export function registerFont(
  path: string,
  options: { family: string; weight?: string; style?: string },
) {
  registerBytes(readFileSync(path), options.family);
}

export async function readBundledFont(filename: string, resolve = localRequire.resolve) {
  const face = bundledFaces.find((font) => font.filename === filename);
  return face && readFile(resolve(`${face.package}/files/${face.filename}`));
}

function unpackWoff(bytes: Buffer) {
  const count = bytes.readUInt16BE(12);
  const length = bytes.readUInt32BE(16);
  if (!count || length > 32 * 1024 * 1024) throw new Error("Invalid WOFF font");
  const sfnt = Buffer.alloc(length);
  bytes.copy(sfnt, 0, 4, 8);
  sfnt.writeUInt16BE(count, 4);
  const selector = Math.floor(Math.log2(count));
  const searchRange = 16 * 2 ** selector;
  sfnt.writeUInt16BE(searchRange, 6);
  sfnt.writeUInt16BE(selector, 8);
  sfnt.writeUInt16BE(16 * count - searchRange, 10);
  let offset = 12 + count * 16;
  for (let index = 0; index < count; index++) {
    const entry = 44 + index * 20;
    const destination = 12 + index * 16;
    const source = bytes.readUInt32BE(entry + 4);
    const compressed = bytes.readUInt32BE(entry + 8);
    const original = bytes.readUInt32BE(entry + 12);
    if (
      source + compressed > bytes.length ||
      offset + original > sfnt.length ||
      compressed > original
    )
      throw new Error("Invalid WOFF table");
    const table = bytes.subarray(source, source + compressed);
    const data =
      compressed === original ? table : inflateSync(table, { maxOutputLength: original });
    if (data.length !== original) throw new Error("Invalid WOFF table length");
    bytes.copy(sfnt, destination, entry, entry + 4);
    sfnt.writeUInt32BE(bytes.readUInt32BE(entry + 16), destination + 4);
    sfnt.writeUInt32BE(offset, destination + 8);
    sfnt.writeUInt32BE(original, destination + 12);
    data.copy(sfnt, offset);
    offset += Math.ceil(original / 4) * 4;
  }
  return sfnt;
}

async function unpackFont(bytes: Buffer) {
  switch (bytes.toString("ascii", 0, 4)) {
    case "wOFF":
      return unpackWoff(bytes);
    case "wOF2": {
      if (bytes.readUInt32BE(16) > 32 * 1024 * 1024) throw new Error("Invalid WOFF2 font");
      const { decompress } = localRequire("wawoff2") as {
        decompress: (bytes: Uint8Array) => Promise<Uint8Array>;
      };
      return Buffer.from(await decompress(bytes));
    }
    default:
      return bytes;
  }
}

function hasFamilyName(table: Buffer) {
  if (table.length < 6) return false;
  const end = 6 + table.readUInt16BE(2) * 12;
  const strings = table.readUInt16BE(4);
  if (strings < end || strings > table.length) return false;
  for (let entry = 6; entry < end; entry += 12) {
    const name = table.readUInt16BE(entry + 6);
    if (name !== 1 && name !== 16) continue;
    const length = table.readUInt16BE(entry + 8);
    const start = strings + table.readUInt16BE(entry + 10);
    if (start + length > table.length) continue;
    const platform = table.readUInt16BE(entry);
    const bytes = table.subarray(start, start + length);
    const family =
      platform === 0 || platform === 3
        ? new TextDecoder("utf-16be", { fatal: true }).decode(bytes)
        : bytes.toString("latin1");
    if (family.replace(/\0/g, "").trim()) return true;
  }
  return false;
}

async function decodeFont(bytes: Buffer) {
  const sfnt = await unpackFont(bytes);
  const end = 12 + sfnt.readUInt16BE(4) * 16;
  if (end > sfnt.length) throw new Error("Invalid font directory");
  const tables = new Map<string, Buffer>();
  for (let entry = 12; entry < end; entry += 16) {
    const start = sfnt.readUInt32BE(entry + 8);
    const length = sfnt.readUInt32BE(entry + 12);
    if (start < end || start + length > sfnt.length) throw new Error("Invalid font table");
    tables.set(sfnt.toString("ascii", entry, entry + 4), sfnt.subarray(start, start + length));
  }
  const name = tables.get("name");
  const maxp = tables.get("maxp");
  if (!name || !hasFamilyName(name) || !maxp || maxp.length < 6 || maxp.readUInt16BE(4) < 2)
    throw new Error("Font is missing a family name or glyphs");
  return sfnt;
}

export async function canRegisterFont(bytes: Buffer) {
  try {
    const key = registerBytes(await decodeFont(bytes), "CanvasUploadValidation");
    engine().GlobalFonts.remove(key);
    return true;
  } catch {
    return false;
  }
}

const registrations = new Map<string, Promise<void>>();

function prepareFace(alias: string, weight: string, read: () => Promise<Buffer>) {
  const id = `${alias}:${weight}`;
  const existing = registrations.get(id);
  if (existing) return existing;
  const pending = (async () => {
    registerBytes(await decodeFont(await read()), alias);
  })().catch((error: unknown) => {
    registrations.delete(id);
    throw error;
  });
  registrations.set(id, pending);
  return pending;
}

export async function registerDocumentFonts(
  document: Pick<CanvasDocument, "layers">,
  resolveFont: (key: string) => Promise<Buffer>,
) {
  const { faces, keys } = documentFonts(document);
  for (const { alias, weight, filename } of faces) {
    await prepareFace(alias, String(weight), async () => (await readBundledFont(filename))!);
  }
  for (const key of keys) {
    await prepareFace(customFontAlias(key), "400", () => resolveFont(key));
  }
}
