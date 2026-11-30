// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- Next also type-checks this worker file.
/// <reference path="./yazl.d.ts" />

import type { Database } from "@ipig/db";
import {
  claimExport, failExport, getExportItems, loadExportEdit, publishExport, recordExportUpload, storedExportScope, updateExportProgress,
  type ExportManifestEntry,
} from "@ipig/db/export-queries";
import { createStorage } from "@ipig/db/storage";
import { randomUUID } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { resolveExportFiles } from "./files.ts";
import { metadataHeader, metadataRow } from "./metadata.ts";

type Storage = ReturnType<typeof createStorage>;
class StaleExport extends Error {}

async function discard(storage: Storage, key: string) {
  await storage.delete(key).catch((error: unknown) => console.error("Could not remove export staging object", error));
}

function addImageEntry(zip: ZipFile, filename: string) {
  const entry = new PassThrough();
  let pending: PassThrough | undefined = entry;
  // yazl keeps entry callbacks until the directory is written. Release the image pipeline once handed off.
  zip.addReadStreamLazy(filename, { compress: false }, (open) => {
    const stream = pending!;
    pending = undefined;
    open(null, stream);
  });
  return entry;
}

async function cleanupStaging(
  row: { brandId: string; stagingKey: string | null; options: { uploadId?: string } },
  environment: NodeJS.ProcessEnv,
) {
  if (!row.stagingKey) return;
  const storage = createStorage(row.brandId, environment);
  try {
    if (row.options.uploadId) await storage.abortMultipartUpload(row.stagingKey, row.options.uploadId);
    await storage.delete(row.stagingKey);
  } finally {
    storage.close();
  }
}

export async function buildExportZip(
  db: Database, id: string, environment: NodeJS.ProcessEnv, jobSignal?: AbortSignal,
) {
  jobSignal?.throwIfAborted();
  const claim = await claimExport(db, id, randomUUID(), (row) => cleanupStaging(row, environment));
  if (!claim) return;
  const { row, stagingKey, options } = claim;
  const storage = createStorage(row.brandId, environment);
  let discardStaging = true;
  try {
    const items = await getExportItems(db, row.brandId, storedExportScope(row), options.content !== "original");
    await updateExportProgress(db, id, stagingKey, 0, items.length);
    if (!items.length) {
      await failExport(db, id, "empty", stagingKey);
      return;
    }

    const abort = new AbortController();
    const signal = jobSignal ? AbortSignal.any([jobSignal, abort.signal]) : abort.signal;
    const zip = new ZipFile();
    const stream = new PassThrough();
    zip.on("error", (error) => abort.abort(error));
    const transfer = pipeline(zip.outputStream, stream, { signal });
    const upload = storage.putStream(stagingKey, stream, "application/zip", signal,
      (uploadId) => recordExportUpload(db, id, stagingKey, options, uploadId));
    const completion = Promise.all([transfer, upload]);
    void completion.catch((error: unknown) => abort.abort(error));
    const rows = [metadataHeader];
    const manifest: ExportManifestEntry[] = [];
    const context = { storage, usedStems: new Set<string>(), brandId: row.brandId, environment };
    try {
      for (const [index, item] of items.entries()) {
        signal.throwIfAborted();
        const { variantId, attemptId, decisionId, design } = item;
        const edit = design ? await loadExportEdit(db, design) : undefined;
        if (design && !edit) throw new StaleExport();
        for (const file of resolveExportFiles(context, item, edit, options)) {
          const entry = addImageEntry(zip, file.filename);
          try {
            await file.writeTo(entry, signal);
          } catch (error) {
            entry.destroy();
            throw error;
          }
          rows.push(metadataRow(file, item));
        }
        manifest.push({ variantId, attemptId, decisionId, design: edit?.design });
        const done = index + 1;
        if (done % 10 === 0 || done === items.length) {
          await updateExportProgress(db, id, stagingKey, done, items.length);
        }
      }
      zip.addReadStream(Readable.from(rows.map((line) => Buffer.from(line))), "metadata.csv", { compress: false });
      zip.end();
      await completion;
    } catch (error) {
      abort.abort(error);
      await Promise.allSettled([transfer, upload]);
      if (error instanceof StaleExport) {
        await failExport(db, id, "stale", stagingKey);
        return;
      }
      throw signal.reason ?? error;
    }

    signal.throwIfAborted();
    // Publish the completed object by switching the DB pointer. This avoids copying the ZIP
    // and also fences expired worker attempts that finish after a newer attempt.
    discardStaging = false;
    const status = await publishExport(db, row, stagingKey, options, manifest, rows.length - 1);
    discardStaging = status !== "ready";
    if (status === "stale") await failExport(db, id, "stale", stagingKey);
  } finally {
    if (discardStaging) await discard(storage, stagingKey);
    storage.close();
  }
}

export async function finishFailedExport(db: Database, id: string, environment: NodeJS.ProcessEnv) {
  const row = await failExport(db, id, "failed");
  if (row) await cleanupStaging(row, environment);
}
