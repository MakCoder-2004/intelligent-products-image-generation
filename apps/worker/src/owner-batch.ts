import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";

import { envSchema } from "@ipig/core";
import { createDatabaseClient } from "@ipig/db";
import { controlBatch } from "@ipig/db/batch-queries";
import {
  createBoss,
  hasOwnerBatchQueues,
  openJobDatabase,
  ownerBatchQueue,
  type BatchQueue,
} from "@ipig/db/jobs";
import { getProviderErrorKind } from "@ipig/providers";
import { z } from "zod";
import { createJobHandler } from "./jobs.ts";

export async function runOwnerBatch(
  values: { batch?: string; preview?: boolean; activate?: boolean; serve?: boolean },
  env: NodeJS.ProcessEnv,
) {
  const batchId = z.uuid().parse(values.batch);
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(env.DATABASE_URL);
  const mode = envSchema.shape.PROVIDER_MODE.parse(env.PROVIDER_MODE);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(databaseUrl).hostname)) {
    throw new Error("Codex batches require a local PostgreSQL database.");
  }
  const server = values.activate || values.serve;
  if (
    server &&
    (values.preview ||
      (values.activate && values.serve) ||
      env.SERVER_CODEX_BATCH_ID !== batchId ||
      !(["codex", "real"].includes(mode) || (mode === "fake" && env.NODE_ENV === "test")))
  ) {
    throw new Error("Server execution requires an explicitly selected Codex batch.");
  }
  if (
    !server &&
    !values.preview &&
    (env.CI || !stdin.isTTY || !stdout.isTTY || !["codex", "real"].includes(mode))
  ) {
    throw new Error("Open a local terminal with Codex enabled to confirm and run the batch.");
  }

  const lease = createDatabaseClient(databaseUrl);
  const boss = createBoss(databaseUrl);
  const { db, close } = openJobDatabase(databaseUrl);
  const stopped = new AbortController();
  const interrupt = () => stopped.abort();
  let running = false;
  let started = false;
  let brandId: string | undefined;
  process.once("SIGINT", interrupt);
  let draining = false;
  const terminate = () => {
    if (server) draining = true;
    else interrupt();
  };
  process.once("SIGTERM", terminate);
  try {
    const batch = await readBatch();
    if (
      !batch ||
      !(await hasOwnerBatchQueues(db, batchId)) ||
      batch.primaryProvider !== "codex" ||
      batch.visionProvider !== "codex" ||
      batch.fallbackProvider
    ) {
      throw new Error("Prepare this batch in New Batch with the owner-present Codex workflow.");
    }
    if (batch.status === "completed" || batch.status === "canceled" || batch.status === "failed") {
      if (values.serve) return;
      throw new Error(`This batch is already ${batch.status}.`);
    }
    brandId = batch.brandId;
    const variants = await db.query.variants.findMany({
      where: (table, { eq }) => eq(table.batchId, batchId),
      columns: { status: true, productId: true },
    });
    const pending = variants.filter(({ status }) => status === "queued" || status === "running");
    console.info(
      JSON.stringify(
        {
          batch: batch.name,
          id: batchId,
          products: new Set(pending.map(({ productId }) => productId)).size,
          pendingImages: pending.length,
          provider: "Codex CLI",
          concurrency: 1,
        },
        null,
        2,
      ),
    );
    if (values.preview) return;
    if (values.serve && batch.status === "paused") return;

    if (!server) {
      const terminal = createInterface({ input: stdin, output: stdout });
      terminal.on("SIGINT", interrupt);
      try {
        const answer = await terminal.question(
          "Type RUN to authorize this batch to use Codex CLI while you are present. Keep the terminal open and press Ctrl+C to stop. ",
          { signal: stopped.signal },
        );
        if (answer.trim() !== "RUN") return;
      } finally {
        terminal.close();
      }
    }

    await lease.connect();
    const {
      rows: [lock],
    } = await lease.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext('ipig Codex quality evaluation')) as locked",
    );
    if (!lock?.locked) throw new Error("Another Codex run is already active in this studio.");
    stopped.signal.throwIfAborted();
    await boss.start();
    started = true;
    // Restart must never undo a browser pause. Only explicit activation resumes.
    running = values.serve
      ? true
      : await controlBatch(db, async () => boss, brandId, batchId, "resume", true);
    if (!running) throw new Error("The batch could not be resumed.");
    if (values.activate) return;

    const environment = {
      ...env,
      PROVIDER_MODE: mode === "fake" ? "fake" : "codex",
      CODEX_CONCURRENCY: "1",
      OPENAI_API_KEY: undefined,
    };
    const handle = createJobHandler(db, environment, boss, undefined, batchId);
    let idleSince = Date.now();
    while (!stopped.signal.aborted && !draining) {
      const state = (await readBatch())?.status;
      if (
        state === "completed" ||
        state === "canceled" ||
        state === "paused" ||
        state === "failed"
      ) {
        console.info(`Batch status: ${state}`);
        running = false;
        return;
      }
      const found =
        (await processNext("qc-variant")) || (!draining && (await processNext("generate-variant")));
      if (server) stopped.signal.throwIfAborted();
      if (found) idleSince = Date.now();
      else {
        if (Date.now() - idleSince > 90_000)
          throw new Error("The batch stopped progressing. Check the queue and ledger.");
        await wait(1000, undefined, { signal: stopped.signal });
      }
    }

    async function processNext(queue: BatchQueue) {
      stopped.signal.throwIfAborted();
      const name = ownerBatchQueue(queue, batchId);
      const [job] = await boss.fetch(name);
      if (!job) return false;
      const heartbeat = setInterval(() => {
        void boss.touch(name, job.id).catch((error: unknown) => {
          console.error("Could not refresh the job lease.", error);
          stopped.abort();
        });
      }, 7000);
      try {
        const result = await handle(queue, { ...job, signal: stopped.signal });
        await boss.complete(
          name,
          job.id,
          result && typeof result === "object" ? result : undefined,
        );
        if (values.serve && result && typeof result === "object" && "stopped" in result) {
          await pauseOnLimit(result.stopped);
        }
        console.info(`${queue}: ${job.id}`);
      } catch (error) {
        await boss.fail(name, job.id, { kind: getProviderErrorKind(error) ?? "JobFailed" });
        if (values.serve) await pauseOnLimit(getProviderErrorKind(error));
        if (stopped.signal.aborted) throw error;
        console.error(`${queue}: ${error instanceof Error ? error.message : "Job failed"}`);
      } finally {
        clearInterval(heartbeat);
      }
      return true;
    }

    async function pauseOnLimit(reason: unknown) {
      if (
        brandId &&
        [
          "QuotaExceeded",
          "BillingError",
          "budget_cap",
          "cost_over_cap",
          "provider_unavailable",
          "BudgetCapReached",
        ].includes(String(reason))
      ) {
        await controlBatch(db, async () => boss, brandId, batchId, "pause", true);
        console.error("Server batch stopped for provider or budget review:", reason);
      }
    }
  } catch (error) {
    if (server || !stopped.signal.aborted) throw error;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    try {
      if (
        !server &&
        running &&
        brandId &&
        (await controlBatch(db, async () => boss, brandId, batchId, "pause", true))
      ) {
        console.info("Batch paused. Run the same command to confirm and resume.");
      }
    } finally {
      try {
        if (started) await boss.stop({ graceful: false });
      } finally {
        await Promise.all([close(), lease.end()]);
      }
    }
  }

  function readBatch() {
    return db.query.batches.findFirst({ where: (table, { eq }) => eq(table.id, batchId) });
  }
}
