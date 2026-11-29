import { envSchema } from "@ipig/core";
import { createDatabaseClient, schema } from "@ipig/db";
import { controlBatch, getBatchDetails, startPlannedBatch } from "@ipig/db/batch-queries";
import { getCanvasProvenance } from "@ipig/db/canvas-queries";
import { createBoss, createJobQueues, openJobDatabase, type BatchJobPayload } from "@ipig/db/jobs";
import { setProviderBudgetCap } from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import { getReviewQueue, saveReviewDecision } from "@ipig/db/review-queries";
import { rejectionReasonSchema, type ReviewDecision } from "@ipig/db/review-input";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { summarizeRun } from "../../../web/src/app/(studio)/batches/[id]/run-data.ts";
import { createJobHandler } from "../jobs.ts";
import { batchFixture, removeBatchFixture } from "./batches.test-fixtures.ts";

test("stores review decisions per attempt and regenerates through the fake worker and ledger", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_review_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  const admin = createDatabaseClient(databaseUrl);
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const { db, close } = openJobDatabase(url.toString());
  const boss = createBoss(url.toString(), { consumer: false });
  let fixture: Awaited<ReturnType<typeof batchFixture>> | undefined;
  let started = false;
  try {
    await runMigrations(db);

    fixture = await batchFixture(db, "Review integration", "#395560", 2);
    const { brandId, productInputs, referenceInputs } = fixture;
    const batchId = randomUUID();
    await boss.start();
    started = true;
    await createJobQueues(boss);
    const handle = createJobHandler(db, {
      ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok",
    }, boss);

    const drain = async (replay = false, afterGenerate?: () => Promise<void>) => {
      for (const queue of ["generate-variant", "qc-variant"] as const) {
        const jobs = await boss.fetch<BatchJobPayload>(queue);
        expect(jobs).toHaveLength(1);
        const [job] = jobs;
        await handle(queue, job);
        if (replay) await handle(queue, job);
        await boss.complete(queue, job.id);
        if (queue === "generate-variant") await afterGenerate?.();
      }
    };
    const submit = (input: ReviewDecision) => saveReviewDecision(db, async () => boss, brandId, input);
    const readQueue = (decision: "all" | "pending" | "approved" | "rejected" = "all") =>
      getReviewQueue(db, brandId, { batch: batchId, decision });
    const readRun = async () => (await getBatchDetails(db, brandId, batchId))!;

    await startPlannedBatch(db, boss, brandId, batchId, {
      name: "Review test", productIds: [[...productInputs.keys()][0]], variantsPerProduct: 1,
      primaryProvider: "openai", fallbackProvider: null, visionProvider: "openai",
    });
    await drain();
    const [initial] = (await readRun()).variants;
    const original = { variantId: initial.id, attemptId: initial.selectedAttemptId! };

    // Legacy decisions with no attempt do not approve a selected image.
    await db.insert(schema.reviewDecisions).values({ variantId: original.variantId, action: "approve" });
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("pending");
    const approval = { ...original, action: "approve", requestId: randomUUID() } as const;
    expect(await submit(approval)).toBe("saved");
    expect(await submit(approval)).toBe("saved");
    expect((await readQueue("approved")).items[0].history[0].decisions).toHaveLength(1);
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("approved");

    const other = { ...original, action: "reject", reason: "other", note: "Bent clasp", requestId: randomUUID() } as const;
    for (const reason of rejectionReasonSchema.options) {
      const rejection = reason === "other" ? other : { ...original, action: "reject", reason, requestId: randomUUID() } as const;
      expect(await submit(rejection)).toBe("saved");
    }
    expect(await submit(other)).toBe("saved");
    expect(await submit(approval)).toBe("saved");
    const [rejected] = (await readQueue("rejected")).items;
    const rejections = rejected.history[0].decisions.filter(({ action }) => action === "reject");
    expect(rejections.map(({ reason }) => reason)).toEqual([...rejectionReasonSchema.options].reverse());
    expect(rejections[0].note).toBe("Bent clasp");
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("rejected");
    expect(rejected.history[0].decisions.filter(({ action }) => action === "approve")).toHaveLength(1);
    expect(await submit({ ...approval, requestId: randomUUID() })).toBe("saved");
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("approved");
    expect(await submit(other)).toBe("saved");
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("approved");

    const alternate = [...referenceInputs.keys()].find((id) =>
      id !== initial.referenceId && referenceInputs.get(id)?.category === "ring",
    )!;
    let target = original;
    let expectedAttempts = 1;
    for (const [option, referenceId, provider] of [
      ["same_reference", initial.referenceId, "openai"],
      ["different_reference", alternate, "openai"],
      ["different_provider", alternate, "codex"],
    ] as const) {
      const request = { ...target, action: "regenerate", option, requestId: randomUUID() } as const;
      expect(await submit(request)).toBe("saved");
      expect(await submit(request)).toBe("saved");
      expect(await submit({ ...request, requestId: randomUUID() })).toBe("stale");
      const queued = await readRun();
      expect(queued.batch.status).toBe("running");
      expect(queued.variants[0]).toMatchObject({ status: "queued", selectedAttemptId: target.attemptId });
      expect(summarizeRun(queued.variants)).toMatchObject({ passed: 0, counts: { openai: 0, codex: 0 } });
      expect(await readQueue()).toMatchObject({ items: [], active: true });
      expect((await readQueue("approved")).active).toBe(false);
      if (option === "same_reference") {
        const batchControl = (action: "pause" | "resume") =>
          controlBatch(db, async () => boss, brandId, batchId, action);
        expect(await batchControl("pause")).toBe(true);
        const [paused] = await boss.fetch<BatchJobPayload>("generate-variant");
        await handle("generate-variant", paused);
        await boss.complete("generate-variant", paused.id);
        expect(await batchControl("resume")).toBe(true);
      }
      await drain(true, async () => {
        const running = await readRun();
        expect(running.variants[0].status).toBe("running");
        expect(summarizeRun(running.variants)).toMatchObject({ passed: 0, counts: { openai: 0, codex: 0 } });
        expect((await getReviewQueue(db, brandId, {
          batch: batchId, decision: "pending", provider: "openai", qc: "passed",
        })).active).toBe(true);
      });
      expect(await submit(request)).toBe("saved");
      expectedAttempts++;
      const run = await readRun();
      expect(run.batch.status).toBe("completed");
      expect(summarizeRun(run.variants)).toMatchObject({ passed: 1, counts: { [provider]: 1 } });
      const [variant] = run.variants;
      expect(variant).toMatchObject({ referenceId, status: "review" });
      expect(variant.promptSnapshot).toContain(referenceInputs.get(referenceId)!.composition);
      if (option === "same_reference") expect(variant.promptSnapshot).toBe(initial.promptSnapshot);
      const [item] = (await readQueue("pending")).items;
      expect(item.attemptId).not.toBe(target.attemptId);
      expect(item).toMatchObject({ state: "pending", provenance: { provider, attempts: expectedAttempts }, qc: { status: "passed" } });
      const previous = item.history.find(({ id }) => id === target.attemptId)!;
      expect(previous.decisions[0]).toMatchObject({ action: "regenerate", reason: option });
      expect(previous.decisions.filter(({ action }) => action === "regenerate")).toHaveLength(1);
      expect((await getCanvasProvenance(db, target.attemptId))?.approval).toBe("pending");
      expect((await getCanvasProvenance(db, item.attemptId))?.approval).toBe("pending");
      target = { variantId: variant.id, attemptId: item.attemptId };
    }

    const [item] = (await readQueue("pending")).items;
    expect(item.differentReference).toBe(false);
    expect(await submit({ ...target, action: "regenerate", option: "different_reference", requestId: randomUUID() }))
      .toBe("noDifferentReference");
    expect(await submit({ ...original, action: "reject", reason: "artifacts", requestId: randomUUID() })).toBe("stale");
    expect(await submit({ ...target, action: "approve", requestId: randomUUID() })).toBe("saved");
    expect((await getCanvasProvenance(db, target.attemptId))?.approval).toBe("approved");
    expect((await getCanvasProvenance(db, original.attemptId))?.approval).toBe("pending");

    const ledger = await db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, batchId));
    const recorded = ledger.filter(({ status }) => status === "recorded");
    expect(recorded).toHaveLength(expectedAttempts * 2);
    for (const attempt of item.history) {
      expect(recorded.filter(({ attemptId }) => attemptId === attempt.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ operation: "generate-variant", provider: attempt.provider, estimatedCostUsd: attempt.estimatedCostUsd }),
        expect.objectContaining({ operation: "qc-variant", provider: "openai" }),
      ]));
    }
    expect((await readQueue("approved")).items[0].history.at(-1)?.decisions)
      .toContainEqual(expect.objectContaining({ action: "reject", reason: "other", note: "Bent clasp" }));

    await setProviderBudgetCap(db, "openai", "0");
    const refused = { ...target, action: "regenerate", option: "different_provider", requestId: randomUUID() } as const;
    expect(await submit(refused)).toBe("saved");
    const [blocked] = await boss.fetch<BatchJobPayload>("generate-variant");
    await expect(handle("generate-variant", blocked)).resolves.toMatchObject({ stopped: "budget_cap" });
    await boss.complete("generate-variant", blocked.id);
    expect((await readRun()).events).toContainEqual(expect.objectContaining({
      type: "provider_refused", from: "openai", reason: "budget_cap",
    }));
    expect((await readQueue("pending")).items[0]).toMatchObject({
      attemptId: target.attemptId, refusal: "budget_cap", provenance: { provider: "codex" },
    });
    expect(await db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, batchId)))
      .toHaveLength(expectedAttempts * 2);

    await setProviderBudgetCap(db, "openai", "100");
    expect(await submit(refused)).toBe("saved");
    expect(await boss.fetch("generate-variant")).toHaveLength(0);
    const retry = { ...refused, requestId: randomUUID() };
    expect(await submit(retry)).toBe("saved");
    await drain(true);
    expect(await submit(refused)).toBe("saved");
    expect(await boss.fetch("generate-variant")).toHaveLength(0);
    const [regenerated] = (await readQueue("pending")).items;
    expect(regenerated.attemptId).not.toBe(target.attemptId);
    expect(regenerated).toMatchObject({ provenance: { provider: "openai", attempts: expectedAttempts + 1 } });
    expect(regenerated.refusal).toBeUndefined();
    const recovered = regenerated.history.find(({ id }) => id === target.attemptId);
    expect(recovered?.decisions.slice(0, 2).map(({ id }) => id)).toEqual([retry.requestId, refused.requestId]);
    expect(await db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, batchId)))
      .toHaveLength((expectedAttempts + 1) * 2);
  } finally {
    try {
      if (started) await boss.stop({ graceful: false });
      if (fixture) await removeBatchFixture(db, fixture);
    } finally {
      await close();
      try {
        await admin.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.end();
      }
    }
  }
}, 120_000);
