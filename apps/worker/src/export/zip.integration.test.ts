import { schema } from "@ipig/db";
import { claimExport, exportApprovalsAreCurrent, recordExportUpload } from "@ipig/db/export-queries";
import { saveReviewDecision } from "@ipig/db/review-queries";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import sharp from "sharp";
import { expect, test } from "vitest";
import { readStoredZip } from "./read-zip.test-fixture.ts";
import { createExportFixture } from "./zip.test-fixture.ts";

test("retries an interrupted ZIP and downloads only currently approved images", async () => {
  await using cleanup = new AsyncDisposableStack();
  const bytes = await sharp({
    create: { width: 8, height: 10, channels: 3, background: "white" },
  }).png().toBuffer();
  const { db, boss, brandId, fixtures, job, storage, keys, output, dispatch, readJob } =
    await createExportFixture(cleanup, 4, bytes);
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
    options: { content: "original", uploadId: expect.any(String) },
  });

  await dispatch();
  resume();
  expect(await orphan).toMatchObject({ name: "NoSuchUpload" });
  await boss.complete("export-zip", job.id);
  const ready = await readJob();
  expect(ready).toMatchObject({ status: "ready", done: 3, total: 3, itemCount: 3, stagingKey: null });
  const finalKey = ready?.fileKey;
  expect(finalKey).toBeTruthy();
  expect(finalKey).not.toBe(interrupted?.stagingKey);
  expect(ready?.options.approvals).toEqual(fixtures.slice(0, 3).map(({ variantId, attemptId }) => ({
    variantId, attemptId, decisionId: expect.any(String),
  })));
  expect(await exportApprovalsAreCurrent(db, ready!)).toBe(true);
  await dispatch();
  expect(await readJob()).toEqual(ready);

  const response = await fetch(await storage.signedUrl(finalKey!, 60, "approved.zip"));
  expect(response.ok).toBe(true);
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="approved.zip"');
  const entries = readStoredZip(Buffer.from(await response.arrayBuffer()));
  expect([...entries.keys()]).toEqual(["ITEM-001_1_4x5.jpg", "ITEM-002_1_4x5.jpg", "ITEM-003_1_4x5.jpg", "metadata.csv"]);
  const metadata = entries.get("metadata.csv")!.toString("utf8");
  expect(metadata.split("\r\n")).toHaveLength(5);
  expect(metadata).toContain("ITEM-003_1_4x5.jpg,ITEM-003,خاتم,Ring,Export batch,Export reference,Credits,fake-image,0.050000,1,passed,");
  expect(metadata).not.toContain("ITEM-004");

  const first = fixtures[0];
  const replacement = randomUUID();
  await db.insert(schema.attempts).values({
    id: replacement, variantId: first.variantId, number: 2, output,
    provider: "openai", model: "fake-image", status: "succeeded", estimatedCostUsd: "0.050000",
  });
  await db.update(schema.variants).set({ selectedAttemptId: replacement }).where(eq(schema.variants.id, first.variantId));
  expect(await saveReviewDecision(db, async () => boss, brandId, {
    variantId: first.variantId, attemptId: replacement, requestId: randomUUID(), action: "approve",
  })).toBe("saved");
  expect(await exportApprovalsAreCurrent(db, ready!)).toBe(false);
}, 45_000);
