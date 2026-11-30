"use server";

import { exportFormatId, exportOptionsSchema, exportScopeSchema, type ExportFormat } from "@ipig/core";
import {
  exportApprovalsAreCurrent, exportBuildOptions, getBrandExport, getExportItems, getExportSummary, loadExportEdit, requestExport, storedExportScope,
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
  const summary = await withDatabase((db) => db.transaction(async (tx) => {
    const summary = await getExportSummary(tx, brandId, scope.data);
    const items = summary.count ? await getExportItems(tx, brandId, scope.data, true) : [];
    const formats = new Map<string, ExportFormat>();
    for (const { design } of items) {
      const edit = design && await loadExportEdit(tx, design);
      for (const size of edit?.design.editedFormats ?? []) formats.set(exportFormatId(size), size);
    }
    return { ...summary, formats: [...formats.values()] };
  }, { isolationLevel: "repeatable read", accessMode: "read only" }));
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
  return withDatabase((db) => db.transaction(async (tx) => {
    const row = await getBrandExport(tx, brandId, id);
    if (!row) return;
    const { status, done, total, itemCount, error } = row;
    if (error === "stale" || (status === "ready" && !await exportApprovalsAreCurrent(tx, row))) {
      return {
        status: "failed" as const, done, total, itemCount, error: "stale" as const,
        rebuild: { scope: storedExportScope(row), options: exportBuildOptions(row.options) },
      };
    }
    return { status, done, total, itemCount, error };
  }, { isolationLevel: "repeatable read", accessMode: "read only" }));
}
