import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase, createDatabaseClient } from "../packages/db/src/index.ts";
import { readDevProviderInputs } from "../packages/providers/src/fixtures/dev-inputs.ts";
import {
  createProviderRegistry,
  loadProviderSettings,
  withSpend,
} from "../packages/providers/src/index.ts";

async function main() {
  if (process.env.CI) throw new Error("The live Codex smoke test is local only");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("Set DATABASE_URL before running the live smoke test");

  const jobId = randomUUID();
  const outputDirectory = resolve("artifacts");
  const outputPath = resolve(outputDirectory, `live-codex-${jobId}.png`);
  const inputImages = await readDevProviderInputs();
  await mkdir(outputDirectory, { recursive: true });
  const env = { ...process.env, PROVIDER_MODE: "codex" };
  const registry = createProviderRegistry(env);
  const client = createDatabaseClient(databaseUrl);
  try {
    await client.connect();
    const db = createDatabase(client);
    const settings = await loadProviderSettings(db, "codex", env);
    const summary = await withSpend(db, {
      provider: "codex",
      operation: "live-smoke-image",
      jobId,
      attempt: 1,
      model: settings.imageModel,
      estimatedCostUsd: settings.estimatedImageCostUsd,
      acquireSlot: () => registry.acquireSlot(settings),
      execute: async (context) => {
        const adapter = registry.getAdapter({ ...settings, imageModel: context.model });
        const { image, ...metadata } = await adapter.generate(
          {
            inputImages,
            prompt:
              "Stage the synthetic product from the first image in the style of the second image.",
            size: "4:5",
          },
          context,
        );
        const saved = await writeFile(outputPath, image.bytes, { flag: "wx" }).then(
          () => true,
          () => false,
        );
        return { outputPath, saved, ...metadata };
      },
    });
    console.info({ jobId, provider: "codex", ...summary });
    if (!summary.saved) throw new Error("The image was generated but could not be saved");
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
