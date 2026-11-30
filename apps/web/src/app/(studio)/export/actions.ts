"use server";

import { exportOptionsSchema, exportScopeSchema } from "@ipig/core";
import {
  exportApprovalsAreCurrent, getBrandExport, getExportSummary, requestExport, storedExportScope,
} from "@ipig/db/export-queries";
import { createStorage } from "@ipig/db/storage";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { getAnalysisProducer } from "../products/analysis-queue";

const requestSchema = z.strictObject({ id: z.uuid(), scope: exportScopeSchema, options: exportOptionsSchema });

export async function previewExport(brand: string, input: unknown) {
  const scope = exportScopeSchema.safeParse(input);
  const brandId = await getSelectedBrandId();
  if (!scope.success || !brandId || brand !== brandId) return;
  const summary = await withDatabase((db) => getExportSummary(db, brandId, scope.data));
  if (!summary.thumbnails.length) return summary;
  const storage = createStorage(brandId);
  try {
    return {
      ...summary, thumbnails: await Promise.all(summary.thumbnails.map((key) => storage.signedUrl(key))),
    };
  } finally {
    storage.close();
  }
}

export async function queueExport(brand: string, input: unknown) {
  const request = requestSchema.safeParse(input);
  const brandId = await getSelectedBrandId();
  if (!request.success || !brandId || brand !== brandId) return;
  const { id, scope, options } = request.data;
  const boss = await getAnalysisProducer();
  return withDatabase((db) => requestExport(db, boss, brandId, id, scope, options));
}

export async function readExport(brand: string, id: string) {
  const brandId = await getSelectedBrandId();
  if (!z.uuid().safeParse(id).success || !brandId || brand !== brandId) return;
  return withDatabase(async (db) => {
    const row = await getBrandExport(db, brandId, id);
    if (!row) return;
    const { status, done, total, itemCount, error } = row;
    if (error === "stale" || (status === "ready" && !await exportApprovalsAreCurrent(db, row))) {
      return {
        status: "failed" as const, done, total, itemCount, error: "stale" as const,
        rebuild: { scope: storedExportScope(row), options: { content: row.options.content } },
      };
    }
    return { status, done, total, itemCount, error };
  });
}
