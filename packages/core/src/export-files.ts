import type { ExportFormat, ExportOptions } from "./export.ts";

export type ExportDesign = {
  id: string;
  revision: string;
  editedFormats: readonly ExportFormat[];
};

type ExportVariant = {
  sku: string;
  position: number;
  output: ExportFormat & { key: string };
};

export type ExportFile = { filename: string; format: string } & (
  | { kind: "original"; key: string }
  | { kind: "edited" }
);

export function exportFormatId({ width, height }: ExportFormat) {
  return `${width}x${height}`;
}

export function resolveEditedFormats(
  design: ExportDesign | null | undefined,
  { content, formats }: ExportOptions,
) {
  if (content === "original" || !design) return [];
  const available = new Set(design.editedFormats.map(exportFormatId));
  return (formats ?? design.editedFormats).map(exportFormatId).filter((id) => available.delete(id));
}

const utf8 = new TextEncoder();
const unsafeFilenameCharacter = /[<>:"/\\|?*%\p{Cc}\p{Cs}\p{Bidi_Control}]/u;
const windowsDeviceName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]) *(?:\.|$)/iu;

function escapeCharacter(character: string) {
  return Array.from(utf8.encode(character), (byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
}

function encodeSku(sku: string) {
  const normalized = sku.normalize("NFKC");
  const stem = normalized.replace(/[. ]+$/u, "");
  const reserved = windowsDeviceName.test(stem);
  const parts = Array.from(stem, (character, index) =>
    (reserved && index === 0) || unsafeFilenameCharacter.test(character) ? escapeCharacter(character) : character,
  ).concat(Array.from(normalized.slice(stem.length), escapeCharacter));
  const encoded = parts.join("");
  if (utf8.encode(encoded).length <= 180) return encoded;

  let prefix = "";
  let length = 0;
  for (const part of parts) {
    length += utf8.encode(part).length;
    if (length > 160) break;
    prefix += part;
  }

  // Keep long names within filesystem limits. %H cannot occur in an escaped SKU.
  let hash = 0xcbf29ce484222325n;
  for (const byte of utf8.encode(normalized)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `${prefix}%H${hash.toString(16).padStart(16, "0")}`;
}

const formatLabels: Readonly<Record<string, string>> = {
  "1080x1350": "4x5",
  "1080x1080": "1x1",
  "1080x1920": "9x16",
};
const presetLabels = new Set(Object.values(formatLabels));

export function exportFiles(
  variant: ExportVariant,
  design: ExportDesign | null | undefined,
  options: ExportOptions,
  usedStems: Set<string>,
): ExportFile[] {
  const sku = encodeSku(variant.sku);
  let stem = `${sku}_${variant.position}`;
  for (let suffix = 2; usedStems.has(stem.toUpperCase()); suffix++) {
    stem = `${sku}-${suffix}_${variant.position}`;
  }
  usedStems.add(stem.toUpperCase());
  const original: ExportFile = {
    kind: "original",
    filename: `${stem}_4x5.jpg`,
    format: exportFormatId(variant.output),
    key: variant.output.key,
  };
  const edited = resolveEditedFormats(design, options).map((format): ExportFile => {
    const label = formatLabels[format] ?? (presetLabels.has(format) ? `${format}px` : format);
    return {
      kind: "edited",
      filename: `${stem}_${label}_edited.jpg`,
      format,
    };
  });
  return options.content === "both" || !edited.length ? [original, ...edited] : edited;
}
