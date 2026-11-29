import { envSchema } from "@ipig/core";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import { reconcileReservations } from "@ipig/db/ledger";
import { registerJobWorkers } from "./jobs.ts";

async function runWorker() {
  const env = envSchema.pick({ DATABASE_URL: true, PROVIDER_MODE: true }).parse(process.env);
  const boss = createBoss(env.DATABASE_URL);
  const { db, close } = openJobDatabase(env.DATABASE_URL);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();

  const stopping = new Promise<void>((resolve) => {
    shutdown.signal.addEventListener("abort", () => resolve(), { once: true });
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    await boss.start();
    await createJobQueues(boss);
    if (!shutdown.signal.aborted) {
      await registerJobWorkers(boss, db);
      const reconcileTimer = setInterval(() => {
        void reconcileReservations(db).catch((error: unknown) => {
          console.error("Could not reconcile spend reservations:", error);
        });
      }, 60_000);
      console.info(`Worker processing jobs in ${env.PROVIDER_MODE} mode.`);
      try {
        await stopping;
      } finally {
        clearInterval(reconcileTimer);
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    try {
      await boss.stop({ graceful: true, timeout: 30_000 });
    } finally {
      await close();
    }
  }
}

void runWorker().catch((error: unknown) => {
  console.error("Worker stopped with an error:", error);
  process.exitCode = 1;
});
