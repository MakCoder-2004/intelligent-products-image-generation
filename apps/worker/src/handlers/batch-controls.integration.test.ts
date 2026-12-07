import { envSchema } from "@ipig/core";
import { createDatabaseClient, schema } from "@ipig/db";
import {
  batchSettingsSchema,
  controlBatch,
  getBatchDetails,
  startPlannedBatch,
} from "@ipig/db/batch-queries";
import {
  createBoss, createJobQueues, createOwnerBatchQueues, openJobDatabase, ownerBatchQueue,
  type BatchJobPayload,
} from "@ipig/db/jobs";
import { runMigrations } from "@ipig/db/migrations";
import { createProviderRegistry, loadProviderSettings } from "@ipig/providers";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { runOwnerBatch } from "../owner-batch.ts";
import { existsSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createJobHandler } from "../jobs.ts";
import { handleBatchJob } from "./batches.ts";
import { batchFixture, removeBatchFixture } from "./batches.test-fixtures.ts";

test("pauses queued generations without spending, resumes once, and cancels without losing outputs", async (testContext) => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_controls_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  const admin = createDatabaseClient(databaseUrl);
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const { db, close } = openJobDatabase(url.toString());
  const boss = createBoss(url.toString(), { consumer: false });
  let fixture: Awaited<ReturnType<typeof batchFixture>> | undefined;
  try {
    await runMigrations(db);
    const {
      rows: [migration],
    } = await db.execute(sql`
      select exists (
        select from pg_enum where enumtypid = 'batch_status'::regtype and enumlabel = 'paused'
      ) as applied
    `);
    testContext.skip(!migration?.applied, "#87 paused batch enum migration is required");
    await boss.start();
    await createJobQueues(boss);
    fixture = await batchFixture(db, "Control batch", "#395560", 3);
    const { brandId, productInputs } = fixture;
    const settings = batchSettingsSchema.parse({
      name: "Control batch",
      productIds: [[...productInputs.keys()][0]],
      variantsPerProduct: 3,
      primaryProvider: "openai",
      fallbackProvider: null,
      visionProvider: "openai",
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
    const run = handler("ok");
    const generate = "generate-variant";
    const qc = "qc-variant";
    const fetchGeneration = () => boss.fetch<BatchJobPayload>(generate, { batchSize: 10 });
    const finishQc = async (handle = run) => {
      for (const job of await boss.fetch<BatchJobPayload>(qc, { batchSize: 10 })) {
        await handle(qc, job);
        await boss.complete(qc, job.id);
      }
    };
    const spend = (id: string) =>
      db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, id));
    const control = (id: string, action: "pause" | "resume" | "cancel") =>
      controlBatch(db, async () => boss, brandId, id, action);

    const pausedId = randomUUID();
    await startPlannedBatch(db, boss, brandId, pausedId, settings);
    const [first, ...waiting] = await fetchGeneration();
    expect(waiting).toHaveLength(2);
    await run(generate, first);
    await boss.complete(generate, first.id);
    await finishQc();
    const beforePause = await spend(pausedId);
    expect(beforePause).toHaveLength(2);

    expect(await control(pausedId, "pause")).toBe(true);
    expect(await control(pausedId, "pause")).toBe(true);
    for (const job of waiting) await run(generate, job);
    await boss.complete(generate, waiting[0].id);
    expect(await spend(pausedId)).toHaveLength(beforePause.length);
    const paused = await getBatchDetails(db, brandId, pausedId);
    expect(paused?.batch.status).toBe("paused");
    expect(
      paused?.variants.filter(({ status, history }) => status === "queued" && !history.length),
    ).toHaveLength(2);

    // Resume while the second paused delivery is still active in pg-boss.
    expect(await control(pausedId, "resume")).toBe(true);
    expect(await control(pausedId, "resume")).toBe(true);
    await run(generate, waiting[1]);
    expect(await spend(pausedId)).toHaveLength(beforePause.length);
    await boss.complete(generate, waiting[1].id);
    const resumed = await fetchGeneration();
    expect(resumed.map(({ data }) => data.variantId).sort()).toEqual(
      waiting.map(({ data }) => data.variantId).sort(),
    );
    for (const job of resumed) {
      await run(generate, job);
      await boss.complete(generate, job.id);
    }
    await finishQc();
    expect((await getBatchDetails(db, brandId, pausedId))?.batch.status).toBe("completed");
    expect(await spend(pausedId)).toHaveLength(6);

    const canceledId = randomUUID();
    await startPlannedBatch(db, boss, brandId, canceledId, settings);
    const [started, ...pending] = await fetchGeneration();
    await run(generate, started);
    await boss.complete(generate, started.id);
    await finishQc(handler("qc_fail_rate:1"));
    const beforeCancel = await spend(canceledId);
    expect(beforeCancel).toHaveLength(2);
    expect(await control(canceledId, "cancel")).toBe(true);
    expect(await control(canceledId, "cancel")).toBe(true);
    expect(await control(canceledId, "resume")).toBe(false);
    for (const job of [...pending, ...(await fetchGeneration())]) {
      await run(generate, job);
      await boss.complete(generate, job.id);
    }
    const canceled = await getBatchDetails(db, brandId, canceledId);
    expect(canceled?.batch.status).toBe("canceled");
    expect(canceled?.variants.find(({ id }) => id === started.data.variantId)).toMatchObject({
      status: "review",
      history: [{ attempt: { status: "succeeded" }, qc: { status: "failed" } }],
    });
    expect(
      canceled?.variants.filter(({ status, history }) => status === "canceled" && !history.length),
    ).toHaveLength(2);
    expect(await spend(canceledId)).toHaveLength(beforeCancel.length);

    const environment = { ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" };
    const ownerId = randomUUID();
    await startPlannedBatch(db, null, brandId, ownerId, {
      ...settings, variantsPerProduct: 1, primaryProvider: "codex", visionProvider: "codex",
    });
    await createOwnerBatchQueues(boss, ownerId);
    const ownerGenerate = ownerBatchQueue(generate, ownerId);
    const ownerQc = ownerBatchQueue(qc, ownerId);
    expect((await getBatchDetails(db, brandId, ownerId))?.batch.status).toBe("paused");
    expect(await boss.fetch(ownerGenerate)).toHaveLength(0);
    expect(await spend(ownerId)).toHaveLength(0);
    expect(await control(ownerId, "resume")).toBe(false);
    expect(await controlBatch(db, async () => boss, brandId, ownerId, "resume", true)).toBe(true);
    expect(await boss.fetch(generate)).toHaveLength(0);

    const [ownerImageJob] = await boss.fetch<BatchJobPayload>(ownerGenerate);
    const unrelated = createJobHandler(db, environment, boss, undefined, randomUUID());
    await expect(unrelated(generate, ownerImageJob)).rejects.toThrow("scoped to its selected batch");
    expect(await spend(ownerId)).toHaveLength(0);
    const owner = createJobHandler(db, environment, boss, undefined, ownerId);
    await owner(generate, ownerImageJob);
    await boss.complete(ownerGenerate, ownerImageJob.id);
    expect(await boss.fetch(qc)).toHaveLength(0);
    const [ownerQcJob] = await boss.fetch<BatchJobPayload>(ownerQc);
    await owner(qc, ownerQcJob);
    await boss.complete(ownerQc, ownerQcJob.id);
    expect((await getBatchDetails(db, brandId, ownerId))?.batch.status).toBe("completed");
    expect(await spend(ownerId)).toMatchObject([{ provider: "codex" }, { provider: "codex" }]);

    const serverId = randomUUID();
    await startPlannedBatch(db, null, brandId, serverId, {
      ...settings, variantsPerProduct: 1, primaryProvider: "codex", visionProvider: "codex",
    });
    await createOwnerBatchQueues(boss, serverId);
    const runServer = (flag: "--activate" | "--serve", selected = serverId) => runOwnerBatch(
      { batch: serverId, activate: flag === "--activate", serve: flag === "--serve" },
      { ...environment, NODE_ENV: "test", DATABASE_URL: url.toString(),
        OPENAI_API_KEY: "", SERVER_CODEX_BATCH_ID: selected },
    );
    await expect(runServer("--activate", ownerId)).rejects.toThrow("explicitly selected");
    await runServer("--serve");
    expect(await spend(serverId)).toHaveLength(0);
    await runServer("--activate");
    await runServer("--serve");
    await runServer("--serve");
    expect((await getBatchDetails(db, brandId, serverId))?.batch.status).toBe("completed");
    expect(await spend(serverId)).toMatchObject([{ provider: "codex" }, { provider: "codex" }]);

    const provider = await loadProviderSettings(db, "openai", environment);
    for (const phase of ["generation", "qc", "qc-retry"] as const) {
      for (const action of ["pause", "cancel"] as const) {
        const id = randomUUID();
        await startPlannedBatch(db, boss, brandId, id, { ...settings, variantsPerProduct: 1 });
        const [imageJob] = await fetchGeneration();
        const queue = phase === "generation" ? generate : qc;
        let job = imageJob;
        if (queue === qc) {
          await run(generate, imageJob);
          await boss.complete(generate, imageJob.id);
          [job] = await boss.fetch<BatchJobPayload>(qc);
          if (phase === "qc-retry") {
            await expect(handler("rate_limited")(qc, job)).rejects.toThrow("rate limited");
          }
        }

        const registry = createProviderRegistry(environment);
        const releaseSlots = await Promise.all(
          Array.from({ length: provider.concurrencyLimit }, () => registry.acquireSlot(provider)),
        );
        let signalWaiting!: () => void;
        const waiting = new Promise<void>((resolve) => {
          signalWaiting = resolve;
        });
        const acquireSlot = registry.acquireSlot.bind(registry);
        vi.spyOn(registry, "acquireSlot").mockImplementation((...args) => {
          signalWaiting();
          return acquireSlot(...args);
        });
        const pending = handleBatchJob({ db, boss, registry, environment }, queue, job.data, job);
        try {
          await Promise.race([
            waiting,
            pending.then(() => { throw new Error("The job did not wait for a slot"); }),
          ]);
          expect(await spend(id)).toContainEqual(
            expect.objectContaining({ operation: queue, status: "reserved" }),
          );
          expect(await control(id, action)).toBe(true);
        } finally {
          for (const release of releaseSlots) release();
          await pending;
        }

        const deferred = (await getBatchDetails(db, brandId, id))!;
        const [variant] = deferred.variants;
        expect(deferred.batch.status).toBe(action === "pause" ? "paused" : "canceled");
        expect(variant.status, `${action} while ${phase} waits for a slot`).toBe(
          action === "pause" ? "queued" : queue === qc ? "review" : "canceled",
        );
        const ledger = await spend(id);
        expect(ledger.filter(({ status }) => status === "recorded")).toHaveLength(queue === qc ? 1 : 0);
        expect(ledger.filter(({ status }) => status === "reserved")).toEqual([]);
        expect(ledger).toContainEqual(expect.objectContaining({
          operation: queue,
          status: "released",
          outcome: { batch_blocked: true },
        }));

        if (action === "pause") {
          expect(await control(id, "resume")).toBe(true);
          await run(queue, job);
          expect(await spend(id)).toHaveLength(ledger.length);
        }
        await boss.complete(queue, job.id);
        if (action === "pause") {
          const [resumedJob] = await boss.fetch<BatchJobPayload>(queue);
          expect(resumedJob.id).not.toBe(job.id);
          await run(queue, resumedJob);
          await boss.complete(queue, resumedJob.id);
          await finishQc();
          expect(await getBatchDetails(db, brandId, id)).toMatchObject({
            batch: { status: "completed" },
            variants: [{ status: "review", history: [{ qc: { status: "passed" } }] }],
          });
          expect((await spend(id)).filter(({ status }) => status === "recorded")).toHaveLength(2);
          if (phase === "qc-retry") {
            expect(await spend(id)).toContainEqual(expect.objectContaining({
              idempotencyKey: `${resumedJob.id}:2`,
              status: "recorded",
            }));
          }
        }
      }
    }
  } finally {
    try {
      await boss.stop();
      if (fixture) await removeBatchFixture(db, fixture);
    } finally {
      await close();
      await admin.query(`DROP DATABASE "${name}"`);
      await admin.end();
    }
  }
}, 60_000);
