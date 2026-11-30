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

function encodeSku(sku: string) {
  const bytes = new TextEncoder().encode(sku);
  const encoded = Array.from(bytes, (byte) => {
    const character = String.fromCharCode(byte);
    return /^[A-Za-z0-9._ -]$/u.test(character)
      ? character
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
  if (encoded.length <= 180) return encoded;

  // Keep long names within filesystem limits. %H cannot occur in an escaped SKU.
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `${encoded.slice(0, 160)}%H${hash.toString(16).padStart(16, "0")}`;
}

export function exportFiles(
  variant: ExportVariant,
  design: ExportDesign | null | undefined,
  options: ExportOptions,
  usedStems: Set<string>,
): ExportFile[] {
  const sku = encodeSku(variant.sku);
  let stem = `${sku}_${variant.position}`;
  for (let suffix = 2; usedStems.has(stem.toLowerCase()); suffix++) {
    stem = `${sku}-${suffix}_${variant.position}`;
  }
  usedStems.add(stem.toLowerCase());
  const original: ExportFile = {
    kind: "original",
    filename: `${stem}_4x5.jpg`,
    format: exportFormatId(variant.output),
    key: variant.output.key,
  };
  const edited = resolveEditedFormats(design, options).map((format): ExportFile => {
    const label =
      format === "1080x1350"
        ? "4x5"
        : format === "1080x1080"
          ? "1x1"
          : format === "1080x1920"
            ? "9x16"
            : format;
    return {
      kind: "edited",
      filename: `${stem}_${label}_edited.jpg`,
      format,
    };
  });
  return options.content === "both" || !edited.length ? [original, ...edited] : edited;
}
