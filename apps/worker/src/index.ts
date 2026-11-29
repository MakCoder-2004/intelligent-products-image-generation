import { once } from "node:events";
import { envSchema } from "@ipig/core";
import { createDatabaseClient } from "@ipig/db";
import { providerNames } from "@ipig/providers";

async function runWorker() {
  const env = envSchema.parse(process.env);
  const client = createDatabaseClient(env.DATABASE_URL);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();

  console.info(`Worker starting in ${providerNames[env.PROVIDER_MODE]} mode.`);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    await client.connect();
    console.info("Worker connected to Postgres and is idle.");
    await once(client, "end", { signal: shutdown.signal });
  } catch (error) {
    if (!(shutdown.signal.aborted && error instanceof Error && error.name === "AbortError")) {
      throw error;
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await client.end();
  }
}

void runWorker().catch((error: unknown) => {
  console.error("Worker stopped with an error:", error);
  process.exitCode = 1;
});
