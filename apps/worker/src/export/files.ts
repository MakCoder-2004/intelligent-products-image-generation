import type { ExportOptions } from "@ipig/core";
import type { ExportItem } from "@ipig/db/export-queries";
import type { createStorage } from "@ipig/db/storage";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";

export function originalFilename(sku: string, position: number, used: Set<string>) {
  const safe = Array.from(sku.normalize("NFKC").replace(/[^\p{L}\p{N}\p{M}_-]+/gu, "_")
    .replace(/^[_-]+|_+$/g, "")).slice(0, 48).join("") || "SKU";
  let name = `${safe}_${position}_4x5.jpg`;
  for (let suffix = 2; used.has(name.toLowerCase()); suffix++) {
    name = `${safe}-${suffix}_${position}_4x5.jpg`;
  }
  used.add(name.toLowerCase());
  return name;
}

type FileContext = { storage: ReturnType<typeof createStorage>; usedNames: Set<string> };
type ExportFile = {
  filename: string;
  writeTo: (destination: Writable, signal: AbortSignal) => Promise<void>;
};

// #93 adds canvas versions and formats here. The archive and CSV use the same file list.
export function resolveExportFiles({ storage, usedNames }: FileContext, item: ExportItem, options: ExportOptions): ExportFile[] {
  switch (options.content) {
    case "original":
      return [{
        filename: originalFilename(item.sku, item.position, usedNames),
        async writeTo(destination, signal) {
          const source = await storage.getStream(item.output.key, signal);
          await pipeline(source, sharp().jpeg({ quality: 92 }), destination, { signal });
        },
      }];
  }
}
