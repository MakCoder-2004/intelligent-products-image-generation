import { resizeCanvas } from "@ipig/canvas/formats";
import type { ExportOptions } from "@ipig/core";
import { schema } from "@ipig/db";
import { getCanvasDesign, openCanvasDesign, updateCanvasDesign } from "@ipig/db/canvas-queries";
import { claimExport, exportApprovalsAreCurrent, lockExportScope, recordExportUpload, storedExportScope } from "@ipig/db/export-queries";
import { saveReviewDecision } from "@ipig/db/review-queries";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { setTimeout } from "node:timers/promises";
import sharp from "sharp";
import { expect, test } from "vitest";
import { readStoredZip } from "./read-zip.test-fixture.ts";
import { createExportFixture } from "./zip.test-fixture.ts";

test("retries an interrupted ZIP, includes the requested edit, and tracks changes to exported images", async () => {
  await using cleanup = new AsyncDisposableStack();
  const bytes = await sharp({
    create: { width: 8, height: 10, channels: 3, background: "white" },
  }).png().toBuffer();
  const square = { width: 1080, height: 1080 };
  const options: ExportOptions = { content: "both", formats: [square] };
  const { db, boss, brandId, fixtures, job, storage, keys, output, dispatch, readJob } =
    await createExportFixture(cleanup, 4, bytes, options);
  const first = fixtures[0];
  const designId = await openCanvasDesign(db, {
    key: output.key, attempt: { id: first.attemptId, variantId: first.variantId },
  });
  const base = (await getCanvasDesign(db, designId))!;
  const revision = randomUUID();
  const squareDocument = resizeCanvas(base.document, square, "color", "#FFFFFF");
  const editedDocument = resizeCanvas(squareDocument, { width: 1080, height: 1920 }, "color", "#FFFFFF");
  expect(await updateCanvasDesign(db, designId, {
    action: "save", revision, expectedRevision: base.revision, document: editedDocument,
  })).toMatchObject({ status: "ok" });
  const { variantId, attemptId } = fixtures[3];
  expect(await saveReviewDecision(db, async () => boss, brandId, {
    variantId, attemptId, requestId: randomUUID(), action: "reject", reason: "artifacts",
  })).toBe("saved");

  // Leave a real upload in progress as if the worker disappeared after uploading its first part.
  const claim = (await claimExport(db, job.id, randomUUID(), async () => {}))!;
  keys.add(claim.stagingKey);
  let reportPart!: () => void;
  const partUploaded = new Promise<void>((resolve) => { reportPart = resolve; });
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => { resume = resolve; });
  const source = Object.assign(new Readable(), {
    async *[Symbol.asyncIterator]() {
      yield Buffer.alloc(16 * 1024 * 1024);
      reportPart();
      await paused;
    },
  });
  const orphan = storage.putStream(claim.stagingKey, source, "application/zip", new AbortController().signal,
    (uploadId) => recordExportUpload(db, job.id, claim.stagingKey, claim.options, uploadId))
    .catch((error: unknown) => error);
  cleanup.defer(async () => { resume(); await orphan; });
  await Promise.race([partUploaded, orphan.then((error) => { throw error; })]);
  const interrupted = await readJob();
  expect(interrupted).toMatchObject({
    status: "running", fileKey: null, stagingKey: claim.stagingKey,
    options: { ...options, uploadId: expect.any(String) },
  });

  await dispatch();
  resume();
  expect(await orphan).toMatchObject({ name: "NoSuchUpload" });
  await boss.complete("export-zip", job.id);
  const ready = await readJob();
  expect(ready).toMatchObject({ status: "ready", done: 3, total: 3, itemCount: 4, stagingKey: null });
  const finalKey = ready?.fileKey;
  expect(finalKey).toBeTruthy();
  expect(finalKey).not.toBe(interrupted?.stagingKey);
  expect(ready?.options.approvals).toEqual(fixtures.slice(0, 3).map(({ variantId, attemptId }, index) => ({
    variantId, attemptId, decisionId: expect.any(String), ...(index === 0 && { edit: { id: designId, revision } }),
  })));
  expect(await exportApprovalsAreCurrent(db, ready!)).toBe(true);
  await dispatch();
  expect(await readJob()).toEqual(ready);

  const response = await fetch(await storage.signedUrl(finalKey!, 60, "approved.zip"));
  expect(response.ok).toBe(true);
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="approved.zip"');
  const entries = readStoredZip(Buffer.from(await response.arrayBuffer()));
  const edited = "ITEM-001_1_1x1_edited.jpg";
  expect([...entries.keys()]).toEqual([
    "ITEM-001_1_4x5.jpg", edited, "ITEM-002_1_4x5.jpg", "ITEM-003_1_4x5.jpg", "metadata.csv",
  ]);
  expect(await sharp(entries.get(edited)!).metadata()).toMatchObject({ format: "jpeg", ...square });
  const metadata = entries.get("metadata.csv")!.toString("utf8");
  const lines = metadata.split("\r\n");
  expect(lines).toHaveLength(6);
  expect(lines[0]).toMatch(/,content,format$/);
  expect(lines.find((line) => line.startsWith(edited))).toMatch(/,edited,1080x1080$/);
  expect(lines.find((line) => line.startsWith("ITEM-001_1_4x5.jpg"))).toMatch(/,original,8x10$/);
  expect(metadata).toContain("ITEM-003_1_4x5.jpg,ITEM-003,خاتم,Ring,Export batch,Export reference,Credits,fake-image,0.050000,1,passed,");
  expect(metadata).not.toContain("ITEM-004");

  let save: ReturnType<typeof updateCanvasDesign> | undefined;
  await db.transaction(async (tx) => {
    await lockExportScope(tx, brandId, storedExportScope(ready!), options);
    expect(await exportApprovalsAreCurrent(tx, ready!)).toBe(true);
    save = updateCanvasDesign(db, designId, {
      action: "save", revision: randomUUID(), expectedRevision: revision,
      document: { ...editedDocument, background: "#F5F5F5" },
    });
    const waiting = Symbol("waiting for ZIP validation");
    expect(await Promise.race([save, setTimeout(100, waiting)])).toBe(waiting);
    expect(await exportApprovalsAreCurrent(tx, ready!)).toBe(true);
  });
  expect(await save).toMatchObject({ status: "ok" });
  expect(await exportApprovalsAreCurrent(db, ready!)).toBe(false);

  const originalSnapshot = {
    ...ready!,
    options: {
      content: "original" as const,
      approvals: ready!.options.approvals?.map(({ variantId, attemptId, decisionId }) => ({
        variantId, attemptId, decisionId,
      })),
    },
  };
  expect(await exportApprovalsAreCurrent(db, originalSnapshot)).toBe(true);
  const replacement = randomUUID();
  await db.insert(schema.attempts).values({
    id: replacement, variantId: first.variantId, number: 2, output,
    provider: "openai", model: "fake-image", status: "succeeded", estimatedCostUsd: "0.050000",
  });
  await db.update(schema.variants).set({ selectedAttemptId: replacement }).where(eq(schema.variants.id, first.variantId));
  expect(await saveReviewDecision(db, async () => boss, brandId, {
    variantId: first.variantId, attemptId: replacement, requestId: randomUUID(), action: "approve",
  })).toBe("saved");
  expect(await exportApprovalsAreCurrent(db, originalSnapshot)).toBe(false);
}, 45_000);
