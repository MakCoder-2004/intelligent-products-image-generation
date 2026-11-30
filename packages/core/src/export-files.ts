export type ExportFormat = {
  width: number;
  height: number;
};

export type ExportDesign = {
  id: string;
  revision: string;
  editedFormats: readonly ExportFormat[];
};

type ExportVariant = {
  sku: string;
  position: number;
  originalKey: string;
};

type ExportFile =
  | { kind: "original"; name: string; key: string }
  | { kind: "edited"; name: string; designId: string; revision: string; format: string };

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
  {
    content = "edited",
    formats,
  }: {
    content?: "edited" | "original" | "both";
    formats?: readonly ExportFormat[];
  },
): ExportFile[] {
  const stem = `${encodeSku(variant.sku)}_${variant.position}`;
  const original: ExportFile = {
    kind: "original",
    name: `${stem}_4x5.jpg`,
    key: variant.originalKey,
  };
  if (content === "original" || !design?.editedFormats.length) return [original];
  const edited = new Set(design.editedFormats.map(({ width, height }) => `${width}x${height}`));
  const files: ExportFile[] = [];
  for (const { width, height } of formats ?? design.editedFormats) {
    const format = `${width}x${height}`;
    if (!edited.delete(format)) continue;
    const label =
      format === "1080x1350"
        ? "4x5"
        : format === "1080x1080"
          ? "1x1"
          : format === "1080x1920"
            ? "9x16"
            : format;
    files.push({
      kind: "edited",
      name: `${stem}_${label}_edited.jpg`,
      designId: design.id,
      revision: design.revision,
      format,
    });
  }
  return content === "both" ? [original, ...files] : files.length ? files : [original];
}
