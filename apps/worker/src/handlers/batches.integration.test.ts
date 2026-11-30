import { envSchema, qcPromptPrefix, qcResultSchema } from "@ipig/core";
import { createDatabaseClient, listBrandReviewImages, schema } from "@ipig/db";
import { batchSettingsSchema, getBatchDetails, startPlannedBatch } from "@ipig/db/batch-queries";
import {
  batchJobPayloadSchema,
  createBoss,
  createJobQueues,
  openJobDatabase,
  type BatchJobPayload,
} from "@ipig/db/jobs";
import { runMigrations } from "@ipig/db/migrations";
import { getProviderBudget, setProviderBudgetCap } from "@ipig/db/ledger";
import { createStorage, objectKey } from "@ipig/db/storage";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test, vi } from "vitest";
import * as fake from "../../../../packages/providers/src/fake.ts";
import { createJobHandler, registerJobWorkers } from "../jobs.ts";
import { batchFixture, removeBatchFixture } from "./batches.test-fixtures.ts";

test("keeps batch inputs, fallback, spend and QC provenance across interruption and retry", async (testContext) => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_batches_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  const admin = createDatabaseClient(databaseUrl);
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const { db, close } = openJobDatabase(url.toString());
  const makeBoss = () => createBoss(url.toString(), { consumer: false });
  let boss = makeBoss();
  const fixtures: Awaited<ReturnType<typeof batchFixture>>[] = [];
  const fakeProvider = fake.createFakeProvider;
  type Invocation = { key: string; prompt: string; bytes: Uint8Array[] };
  const generation: Invocation[] = [];
  const checks: Invocation[] = [];
  const capture = vi.spyOn(fake, "createFakeProvider").mockImplementation((...args) => {
    const adapter = fakeProvider(...args);
    const { generate, analyze } = adapter;
    adapter.generate = async (input, context) => {
      generation.push({
        key: context.idempotencyKey,
        prompt: input.prompt,
        bytes: input.inputImages.map(({ bytes }) => bytes),
      });
      return generate(input, context);
    };
    adapter.analyze = async (input, context) => {
      if (input.prompt.startsWith(qcPromptPrefix)) {
        checks.push({
          key: context.idempotencyKey,
          prompt: input.prompt,
          bytes: input.images.map(({ bytes }) => bytes),
        });
      }
      return analyze(input, context);
    };
    return adapter;
  });
  const queue = "generate-variant";
  const qcQueue = "qc-variant";
  const settings = (fixture: (typeof fixtures)[number], overrides: object = {}) =>
    batchSettingsSchema.parse({
      name: "Integration batch",
      productIds: [...fixture.productInputs.keys()],
      variantsPerProduct: 4,
      primaryProvider: "openai",
      fallbackProvider: "codex",
      visionProvider: "openai",
      ...overrides,
    });
  const handler = (scenario: string) =>
    createJobHandler(
      db,
      {
        ...process.env,
        PROVIDER_MODE: "fake",
        FAKE_PROVIDER_SCENARIO: scenario,
      },
      boss,
    );
  const spend = (batchId: string) =>
    db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, batchId));
  const workerEnv = {
    ...process.env,
    PROVIDER_MODE: "fake",
    FAKE_PROVIDER_SCENARIO: "quota_after:3",
  };
  try {
    await runMigrations(db);
    const migratedTestDb = createDatabaseClient(url.toString());
    await migratedTestDb.connect();
    let hasBatchSchema;
    try {
      const {
        rows: [row],
      } = await migratedTestDb.query<{ table_name: string | null }>(
        "select to_regclass('public.batch_events') as table_name",
      );
      hasBatchSchema = !!row?.table_name;
    } finally {
      await migratedTestDb.end();
    }
    testContext.skip(!hasBatchSchema, "#86 schema migration is required");
    await boss.start();
    await createJobQueues(boss);

    const first = await batchFixture(db, "Orchard", "#163721");
    fixtures.push(first);
    const second = await batchFixture(db, "Seaside", "#e5ae8d", 2);
    fixtures.push(second);
    const firstId = randomUUID();
    await registerJobWorkers(boss, db, workerEnv);
    await boss.offWork(qcQueue);
    let resume!: () => void;
    const interruptedGate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const send = boss.send.bind(boss);
    let qcEnqueues = 0;
    let interruptedId: string | undefined;
    const checkpoint = vi.spyOn(boss, "send").mockImplementation(async (name, data, options) => {
      if (name === qcQueue && ++qcEnqueues === 4) {
        interruptedId = batchJobPayloadSchema.parse(data).variantId;
        await interruptedGate;
        throw new Error("Interrupted after recording spend");
      }
      return send(name, data, options);
    });
    try {
      expect(await startPlannedBatch(db, boss, first.brandId, firstId, settings(first))).toEqual({
        id: firstId,
      });
      expect(await startPlannedBatch(db, boss, first.brandId, firstId, settings(first))).toEqual({
        id: firstId,
      });
      expect(await getBatchDetails(db, second.brandId, firstId)).toBeUndefined();
      const initial = (await getBatchDetails(db, first.brandId, firstId))!;
      expect(initial.variants).toHaveLength(6);
      for (const { id } of initial.variants) {
        expect(await boss.getJobById(queue, id)).toMatchObject({
          singletonKey: id,
          data: { source: "batch", batchId: firstId, variantId: id },
        });
      }
      await expect.poll(() => interruptedId, { timeout: 30_000 }).toBeDefined();
      expect(generation).toHaveLength(5);
      expect((await spend(firstId)).filter(({ operation }) => operation === queue)).toHaveLength(5);
      const interrupted = await getBatchDetails(db, first.brandId, firstId);
      expect(interrupted?.events).toHaveLength(1);
      expect(
        interrupted?.variants
          .find(({ id }) => id === interruptedId)
          ?.history.map(({ attempt }) => attempt.status),
      ).toEqual(["failed", "running"]);
    } finally {
      try {
        await boss.stop({ graceful: false });
      } finally {
        resume();
        checkpoint.mockRestore();
      }
    }

    boss = makeBoss();
    await boss.start();
    expect(await boss.getJobById(queue, interruptedId!)).toMatchObject({ state: "retry" });
    await registerJobWorkers(boss, db, workerEnv);
    await expect
      .poll(() => getBatchDetails(db, first.brandId, firstId), { timeout: 35_000 })
      .toMatchObject({ batch: { status: "completed" } });
    expect(await boss.getJobById(queue, interruptedId!)).toMatchObject({
      state: "completed",
      retryCount: 1,
    });
    const completed = (await getBatchDetails(db, first.brandId, firstId))!;
    expect(completed.batch).toMatchObject({
      status: "completed",
      routerState: { batchProvider: "codex", disabledProviders: ["openai"] },
    });
    expect(completed.events).toMatchObject([
      { type: "provider_switch", from: "openai", to: "codex", reason: "QuotaExceeded" },
    ]);
    const firstSpend = await spend(firstId);
    expect(firstSpend).toHaveLength(14);
    expect(firstSpend.filter(({ status }) => status === "recorded")).toHaveLength(12);
    expect(
      firstSpend.filter(({ status, operation }) => status === "released" && operation === queue),
    ).toMatchObject([{ provider: "openai", operation: queue }]);
    expect(
      firstSpend.filter(({ status, operation }) => status === "released" && operation === qcQueue),
    ).toMatchObject([{ provider: "openai", operation: qcQueue }]);
    expect(firstSpend.filter(({ status }) => status === "reserved")).toEqual([]);
    expect(generation).toHaveLength(7);
    expect(checks).toHaveLength(6);
    expect(completed.variants.flatMap(({ history }) => history)).toHaveLength(7);
    const selectedProviders = completed.variants
      .map(({ history }) => history.at(-1)?.attempt.provider)
      .sort();
    expect(selectedProviders).toEqual(["codex", "codex", "codex", "openai", "openai", "openai"]);

    await boss.stop();
    boss = makeBoss();
    await boss.start();
    const secondId = randomUUID();
    await startPlannedBatch(
      db,
      boss,
      second.brandId,
      secondId,
      settings(second, { primaryProvider: "codex", fallbackProvider: null }),
    );
    const secondBase = new Map(
      (await getBatchDetails(db, second.brandId, secondId))!.variants.map(
        ({ id, promptSnapshot }) => [id, promptSnapshot],
      ),
    );
    const handle = handler("qc_fail_rate:1");
    for (let generationIndex = 0; generationIndex < 2; generationIndex++) {
      const jobs = await boss.fetch<BatchJobPayload>(queue, { batchSize: 10 });
      expect(jobs).toHaveLength(4);
      for (const job of jobs) {
        await handle(queue, job);
        await boss.complete(queue, job.id);
      }
      for (const job of await boss.fetch<BatchJobPayload>(qcQueue, { batchSize: 10 })) {
        await handle(qcQueue, job);
        await boss.complete(qcQueue, job.id);
      }
    }
    expect(await boss.fetch(queue)).toHaveLength(0);
    const flagged = (await getBatchDetails(db, second.brandId, secondId))!;
    const secondSpend = await spend(secondId);
    expect(secondSpend).toHaveLength(16);
    expect(flagged.batch.status).toBe("completed");
    for (const variant of flagged.variants) {
      expect(variant.status).toBe("review");
      expect(variant.promptSnapshot.startsWith(secondBase.get(variant.id)!)).toBe(true);
      expect(variant.promptSnapshot).toContain("number of link rows");
      expect(variant.promptSnapshot).not.toContain("A hidden part of the setting cannot be compared");
      expect(variant.history.map(({ attempt, qc }) => [attempt.kind, qc?.status])).toEqual([
        ["initial", "failed"],
        ["regeneration", "failed"],
      ]);
      expect(variant.history[0].attempt.output?.key).not.toBe(
        variant.history[1].attempt.output?.key,
      );
      expect(qcResultSchema.parse(variant.history[1].qc?.details)).toMatchObject({
        passed: false,
        fidelity: { geometry: { status: "fail" }, setting: { status: "uncertain" } },
      });
    }

    for (const [fixture, details, ledger] of [
      [first, completed, firstSpend],
      [second, flagged, secondSpend],
    ] as const) {
      const review = await listBrandReviewImages(db, fixture.brandId);
      expect(review.map(({ id }) => id).sort()).toEqual(
        details.variants.map(({ id }) => id).sort(),
      );
      expect(new Set(ledger.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(ledger.length);
      for (const variant of details.variants) {
        expect(variant.status).toBe("review");
        const product = fixture.productInputs.get(variant.productId)!;
        const reference = fixture.referenceInputs.get(variant.referenceId)!;
        expect(reference.category).toBe(product.category);
        expect(variant.plannerReasons).toContainEqual(
          expect.objectContaining({ code: "category_match" }),
        );
        expect(variant.promptSnapshot).toContain(product.target);
        expect(variant.promptSnapshot).toContain(product.uncertainty);
        expect(variant.promptSnapshot).toContain(reference.composition);
        if (variant.position % 2 === 1) {
          expect(variant.promptSnapshot).toContain(`Recolor the existing Paper (background) to ${fixture.palette}`);
        } else {
          expect(variant.promptSnapshot).toContain("Keep all existing scene colors unchanged");
          expect(variant.promptSnapshot).not.toContain("Recolor the existing Paper");
        }
        for (const { attempt, qc } of variant.history) {
          const row = ledger.find(
            ({ attemptId, operation }) => attemptId === attempt.id && operation === queue,
          )!;
          expect(row).toMatchObject({
            provider: attempt.provider,
            model: attempt.model,
            estimatedCostUsd: attempt.estimatedCostUsd,
          });
          const calls = generation.filter(({ key }) => key === row.idempotencyKey);
          expect(calls).toHaveLength(1);
          const [call] = calls;
          const basePrompt = secondBase.get(variant.id) ?? variant.promptSnapshot;
          expect(call.prompt).toBe(attempt.kind === "regeneration" ? variant.promptSnapshot : basePrompt);
          expect(Buffer.from(call.bytes[0])).toEqual(product.bytes);
          expect(Buffer.from(call.bytes[1])).toEqual(reference.bytes);
          if (attempt.status === "succeeded") {
            expect(attempt).toMatchObject({
              durationMs: expect.any(Number),
              output: { width: 1080, height: 1350, key: expect.stringContaining(fixture.brandId) },
            });
            expect(qc?.attemptId).toBe(attempt.id);
            const qcSpend = ledger.find(
              ({ attemptId, operation }) => attemptId === attempt.id && operation === qcQueue,
            )!;
            const invocations = checks.filter(({ key }) => key === qcSpend.idempotencyKey);
            expect(invocations).toHaveLength(1);
            const [check] = invocations;
            expect(check.prompt).toContain(basePrompt);
            expect(check.prompt).toContain(product.uncertainty);
            expect(Buffer.from(check.bytes[0])).toEqual(product.bytes);
            const storage = createStorage(fixture.brandId);
            try {
              expect(Buffer.from(check.bytes[1])).toEqual(
                Buffer.from((await storage.get(attempt.output!.key)).bytes),
              );
            } finally {
              storage.close();
            }
          }
        }
        const selected = variant.history.at(-1)!;
        expect(review.find(({ id }) => id === variant.id)).toMatchObject({
          status: "review",
          flagged: fixture === second,
          reasons: qcResultSchema.parse(selected.qc?.details).reasons,
          finalImage: selected.attempt.output,
        });
      }
    }
    expect(await db.select({ id: schema.reviewDecisions.id }).from(schema.reviewDecisions)).toEqual([]);

    const rateBatch = randomUUID();
    await boss.updateQueue(queue, { retryDelay: 1 });
    await boss.updateQueue(qcQueue, { retryDelay: 1 });
    await registerJobWorkers(boss, db, {
      ...process.env,
      PROVIDER_MODE: "fake",
      FAKE_PROVIDER_SCENARIO: "rate_limited",
    });
    await startPlannedBatch(
      db,
      boss,
      first.brandId,
      rateBatch,
      settings(first, {
        productIds: [[...first.productInputs.keys()][0]],
        variantsPerProduct: 1,
      }),
    );
    const [rateVariant] = (await getBatchDetails(db, first.brandId, rateBatch))!.variants;
    await expect
      .poll(() => boss.getJobById(queue, rateVariant.id), { interval: 50, timeout: 10_000 })
      .toMatchObject({ state: "retry", output: { kind: "RateLimited" } });
    await expect
      .poll(() => getBatchDetails(db, first.brandId, rateBatch), { timeout: 30_000 })
      .toMatchObject({ batch: { status: "completed" }, variants: [{ status: "review" }] });
    expect((await spend(rateBatch)).filter(({ status }) => status === "recorded")).toHaveLength(2);

    await boss.stop();
    boss = makeBoss();
    await boss.start();
    const run = handler("ok");
    const setRemainingCredits = async (micros: number) => {
      const budget = await getProviderBudget(db, "openai");
      await setProviderBudgetCap(
        db,
        "openai",
        ((budget.spentMicros + micros) / 1_000_000).toFixed(6),
      );
    };
    const oneVariant = {
      productIds: [[...first.productInputs.keys()][0]],
      variantsPerProduct: 1,
    };

    // Credits can cover the image alone. Only Codex generation with Credits QC fits.
    await setRemainingCredits(100_000);
    const tightBatch = randomUUID();
    await startPlannedBatch(db, boss, first.brandId, tightBatch, settings(first, oneVariant));
    const [imageJob] = await boss.fetch<BatchJobPayload>(queue);
    const [variant] = (await getBatchDetails(db, first.brandId, tightBatch))!.variants;
    const input = variant.generationInput!;
    const missingKey = objectKey(first.brandId, "variants", variant.id, "missing.png");
    const setInput = (generationInput: typeof input) =>
      db.update(schema.variants).set({ generationInput }).where(eq(schema.variants.id, variant.id));

    await setInput({ ...input, referenceImageKey: missingKey });
    const generationCount = generation.length;
    await expect(run(queue, imageJob)).rejects.toThrow();
    expect(generation).toHaveLength(generationCount);
    expect(await spend(tightBatch)).toMatchObject([
      { provider: "codex", operation: queue, status: "reserved", outcome: null },
    ]);
    await setInput(input);
    await run(queue, imageJob);
    await boss.complete(queue, imageJob.id);

    const [qcJob] = await boss.fetch<BatchJobPayload>(qcQueue);
    await setInput({ ...input, productImageKey: missingKey });
    const qcCount = checks.length;
    await expect(run(qcQueue, qcJob)).rejects.toThrow();
    expect(checks).toHaveLength(qcCount);
    expect(await spend(tightBatch)).toContainEqual(
      expect.objectContaining({
        provider: "openai",
        operation: qcQueue,
        status: "reserved",
        outcome: { qc_held: true, image_job_id: imageJob.id },
      }),
    );
    await setInput(input);
    await run(qcQueue, qcJob);
    await boss.complete(qcQueue, qcJob.id);
    expect((await spend(tightBatch)).filter(({ status }) => status === "recorded")).toHaveLength(2);
    expect(generation).toHaveLength(generationCount + 1);
    expect(checks).toHaveLength(qcCount + 1);

    await setRemainingCredits(10_000);
    const qcBlockedBatch = randomUUID();
    await startPlannedBatch(
      db,
      boss,
      first.brandId,
      qcBlockedBatch,
      settings(first, {
        ...oneVariant,
        primaryProvider: "codex",
        fallbackProvider: null,
      }),
    );
    const [blockedJob] = await boss.fetch<BatchJobPayload>(queue);
    await run(queue, blockedJob);
    await boss.complete(queue, blockedJob.id);
    expect(generation).toHaveLength(generationCount + 1);
    expect(await spend(qcBlockedBatch)).toEqual([]);
    expect(await getBatchDetails(db, first.brandId, qcBlockedBatch)).toMatchObject({
      batch: { status: "failed" },
      variants: [{ status: "failed", history: [] }],
      events: [{ type: "provider_refused", from: "codex", reason: "budget_cap" }],
    });
  } finally {
    capture.mockRestore();
    try {
      await boss.stop({ graceful: false });
      for (const fixture of fixtures) await removeBatchFixture(db, fixture);
    } finally {
      await close();
      await admin.query(`DROP DATABASE "${name}"`);
      await admin.end();
    }
  }
}, 120_000);
