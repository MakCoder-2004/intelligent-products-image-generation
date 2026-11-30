import { envSchema } from "@ipig/core";
import { createDatabaseClient, getSpendEntry, schema } from "@ipig/db";
import {
  createBoss,
  createJobQueues,
  enqueueJob,
  listRecentDevJobs,
  openJobDatabase,
} from "@ipig/db/jobs";
import {
  dispatchSpend,
  getProviderBudget,
  releaseJobReservations,
  reserveSpend,
  setProviderBudgetCap,
  spendKey,
} from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import { BillingError, withSpend } from "@ipig/providers";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createJobHandler, registerJobWorkers } from "./jobs.ts";

test("recovers dispatched jobs, reconciles terminal holds and enforces caps across retries and waits", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_test_${randomUUID().replaceAll("-", "")}`;
  const testUrl = new URL(databaseUrl);
  testUrl.pathname = `/${name}`;
  const admin = createDatabaseClient(databaseUrl);
  const queue = "generate-variant";
  const data = { source: "dev", provider: "openai" };
  const poll = { timeout: 8_000, interval: 50 };

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = testUrl.toString();
    const { db, close } = openJobDatabase(url);
    const createTestBoss = () => createBoss(url, { consumer: false });
    let boss = createTestBoss();
    const entry = (id: string, attempt = 1) => getSpendEntry(db, spendKey(id, attempt));
    const status = (id: string) => boss.getJobById(queue, id);
    const hold = (jobId: string) =>
      reserveSpend(db, {
        jobId,
        attempt: 1,
        provider: "openai",
        operation: queue,
        model: "fake-openai-image",
        estimatedCostUsd: "0.10",
      });
    try {
      await runMigrations(db);
      const missing = randomUUID();
      await hold(missing);
      await db.update(schema.spendLedger).set({ updatedAt: new Date(0) });
      await boss.start();
      await createJobQueues(boss);
      await boss.updateQueue(queue, { retryDelay: 0, retryBackoff: false });
      await boss.updateQueue("analyze-product", { retryLimit: 0 });
      await registerJobWorkers(boss, db, {
        PROVIDER_MODE: "fake",
        FAKE_PROVIDER_SCENARIO: "slow:30",
      });
      expect(await entry(missing)).toMatchObject({ status: "released" });

      const interrupted = await enqueueJob(boss, queue, data);
      const terminal = await enqueueJob(boss, "analyze-product", { ...data, provider: "codex" });
      const dispatched = { status: "reserved", outcome: { dispatched: true } };
      await expect
        .poll(async () => Promise.all([entry(interrupted), entry(terminal)]), poll)
        .toMatchObject([dispatched, dispatched]);
      expect(await status(interrupted)).toMatchObject({ state: "active", retryCount: 0 });
      await boss.stop({ graceful: false });

      boss = createTestBoss();
      await boss.start();
      expect(await status(interrupted)).toMatchObject({ state: "retry" });
      expect(await boss.getJobById("analyze-product", terminal)).toMatchObject({ state: "failed" });
      const blocked = await enqueueJob(boss, queue, data);
      expect(await hold(blocked)).toMatchObject({ status: "reserved", outcome: null });
      await setProviderBudgetCap(db, "openai", "0.10");
      await registerJobWorkers(boss, db, { PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" });
      await expect
        .poll(() => status(interrupted), poll)
        .toMatchObject({
          state: "completed",
          retryCount: 1,
          output: { model: "fake-openai-image", estimatedCostUsd: 0.1 },
        });
      const attempts = (await db.select().from(schema.spendLedger)).filter(({ idempotencyKey }) =>
        idempotencyKey.startsWith(`${interrupted}:`),
      );
      expect(attempts).toEqual([
        expect.objectContaining({
          idempotencyKey: spendKey(interrupted, 1),
          status: "recorded",
        }),
      ]);
      await expect
        .poll(() => status(blocked), poll)
        .toMatchObject({ state: "failed", output: { kind: "BudgetCapReached" } });
      await expect
        .poll(async () => Promise.all([entry(blocked), entry(terminal)]), poll)
        .toMatchObject([
          { status: "released", outcome: null },
          { status: "reserved", outcome: { dispatched: true, needs_reconciliation: true } },
        ]);
      expect(await listRecentDevJobs(db)).toContainEqual(
        expect.objectContaining({ id: blocked, state: "failed", errorKind: "BudgetCapReached" }),
      );
      expect(await getProviderBudget(db, "openai")).toMatchObject({
        spentMicros: 100_000,
        reservedMicros: 0,
        reached: true,
      });
      await boss.stop({ graceful: false });

      boss = createTestBoss();
      await boss.start();
      await boss.updateQueue(queue, { retryDelay: 1 });
      await setProviderBudgetCap(db, "openai", "0.20");
      await registerJobWorkers(boss, db, {
        PROVIDER_MODE: "fake",
        FAKE_PROVIDER_SCENARIO: "rate_limited",
      });
      const retry = await enqueueJob(boss, queue, data);
      await expect
        .poll(() => status(retry), poll)
        .toMatchObject({ state: "retry", output: { kind: "RateLimited" } });
      await expect
        .poll(() => status(retry), poll)
        .toMatchObject({ state: "completed", retryCount: 2 });
      for (const attempt of [1, 2]) {
        expect(await entry(retry, attempt)).toMatchObject({
          status: "released",
          outcome: { kind: "RateLimited" },
        });
      }
      expect(await entry(retry, 3)).toMatchObject({ status: "recorded" });
      expect(await getProviderBudget(db, "openai")).toMatchObject({
        spentMicros: 200_000,
        reservedMicros: 0,
      });

      await setProviderBudgetCap(db, "openai", null);
      const handleJob = createJobHandler(db, {
        PROVIDER_MODE: "fake",
        FAKE_PROVIDER_SCENARIO: "slow:30",
      });
      const holder = randomUUID();
      const waiting = randomUUID();
      const stopHolder = new AbortController();
      const holding = handleJob(queue, { id: holder, data, signal: stopHolder.signal }).catch(
        (error: unknown) => error,
      );
      try {
        await expect.poll(() => entry(holder), poll).toMatchObject(dispatched);
        const result = handleJob(queue, { id: waiting, data }).catch((error: unknown) => error);
        await expect.poll(() => entry(waiting), poll).toMatchObject({ status: "reserved" });
        await setProviderBudgetCap(db, "openai", "0");
        stopHolder.abort();
        expect(await result).toMatchObject({ kind: "BudgetCapReached" });
        expect(await entry(waiting)).toMatchObject({ status: "reserved", outcome: null });
      } finally {
        stopHolder.abort();
        await holding;
      }

      await boss.stop({ graceful: false });
      boss = createTestBoss();
      await boss.start();
      const beforeRestart = await getProviderBudget(db, "openai");
      const cap = (beforeRestart.spentMicros + beforeRestart.reservedMicros + 200_000) / 1_000_000;
      await setProviderBudgetCap(db, "openai", String(cap));
      const realMode = {
        PROVIDER_MODE: "real",
        CODEX_BIN: `missing-codex-${randomUUID()}`,
        get OPENAI_API_KEY(): string {
          throw new Error("Dev jobs must not read the OpenAI API key");
        },
      };
      const interruptedReal = await Promise.all(
        (["openai", "codex"] as const).map(async (provider) => {
          const id = await enqueueJob(boss, queue, { ...data, provider });
          const reservation = await reserveSpend(db, {
            jobId: id,
            attempt: 1,
            provider,
            operation: queue,
            model: `${provider}-image`,
            estimatedCostUsd: provider === "openai" ? "0.20" : "0",
          });
          if (typeof reservation === "string") throw new Error(`Unexpected ${reservation} refusal`);
          // The older OpenAI checkpoint did not record replayability.
          expect(
            await dispatchSpend(db, reservation, { replayable: provider === "openai" }),
          ).toBe("dispatched");
          return id;
        }),
      );
      await registerJobWorkers(boss, db, realMode);
      for (const id of interruptedReal) {
        await expect.poll(() => status(id), poll).toMatchObject({
          state: "failed",
          output: { kind: "NeedsReconciliation" },
        });
        expect(await entry(id)).toMatchObject({
          status: "reserved",
          outcome: { dispatched: true, needs_reconciliation: true },
        });
        expect(await entry(id, 2)).toBeUndefined();
        expect(await listRecentDevJobs(db)).toContainEqual(
          expect.objectContaining({ id, errorKind: "NeedsReconciliation" }),
        );
      }
      expect(await getProviderBudget(db, "openai")).toMatchObject({
        spentMicros: beforeRestart.spentMicros,
        reservedMicros: beforeRestart.reservedMicros + 200_000,
        reached: true,
      });

      await setProviderBudgetCap(db, "openai", null);
      const fetch = vi.spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected network request"));
      try {
        const handler = createJobHandler(db, realMode);
        await expect(handler("analyze-product", { id: randomUUID(), data })).resolves.toEqual({
          description: "A polished ring with a single stone",
        });
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        fetch.mockRestore();
      }

      // Product-location keys survive a failed application. Only a reservation
      // released before dispatch may be used by the next application's job.
      const location = {
        jobId: randomUUID(),
        imageJobId: randomUUID(),
        attempt: 1,
        provider: "openai" as const,
        operation: "locate-product",
        model: "fake-openai-vision",
        estimatedCostUsd: "0.01",
      };
      await expect(withSpend(db, {
        ...location,
        prepare: async () => { throw new Error("Storage unavailable"); },
      })).rejects.toThrow("Storage unavailable");
      await releaseJobReservations(db, location.imageJobId);
      expect(await entry(location.jobId)).toMatchObject({ status: "released" });
      const execute = vi.fn(async () => { throw new BillingError("Provider refused"); });
      for (let application = 0; application < 2; application++) {
        await expect(withSpend(db, { ...location, imageJobId: randomUUID(), execute }))
          .rejects.toThrow("Provider refused");
      }
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await entry(location.jobId)).toMatchObject({
        status: "released",
        outcome: { ok: false, kind: "BillingError" },
      });
    } finally {
      try {
        await boss.stop({ graceful: false });
      } finally {
        await close();
        await admin.query(`DROP DATABASE "${name}"`);
      }
    }
  } finally {
    await admin.end();
  }
}, 60_000);
