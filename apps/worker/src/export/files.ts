import { exportFiles, type ExportFile, type ExportOptions } from "@ipig/core";
import type { ExportEdit, ExportItem } from "@ipig/db/export-queries";
import type { createStorage } from "@ipig/db/storage";
import { Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { flattenDesign } from "../handlers/flatten-design.ts";

type FileContext = {
  storage: ReturnType<typeof createStorage>;
  usedStems: Set<string>;
  brandId: string;
  environment: NodeJS.ProcessEnv;
};
type WritableExportFile = ExportFile & {
  writeTo: (destination: Writable, signal: AbortSignal) => Promise<void>;
};

export function resolveExportFiles(
  { storage, usedStems, brandId, environment }: FileContext,
  item: ExportItem, edit: ExportEdit | undefined, options: ExportOptions,
): WritableExportFile[] {
  return exportFiles(item, edit?.design, options, usedStems).map((file) => ({
    ...file,
    async writeTo(destination, signal) {
      if (file.kind === "original") {
        const source = await storage.getStream(file.key, signal);
        await pipeline(source, sharp().jpeg({ quality: 92 }), destination, { signal });
        return;
      }
      signal.throwIfAborted();
      const jpeg = edit && await flattenDesign(brandId, edit.document, file.format, "jpeg", environment);
      if (!jpeg) throw new Error("Missing edited export format");
      await pipeline(Readable.from([jpeg]), destination, { signal });
    },
  }));
}
