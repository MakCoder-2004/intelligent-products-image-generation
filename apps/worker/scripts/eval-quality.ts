import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { envSchema } from "@ipig/core";
import { createBrand, createDatabaseClient } from "@ipig/db";
import { getBatchDetails, getBatchPlanning, startPlannedBatch } from "@ipig/db/batch-queries";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import { runMigrations } from "@ipig/db/migrations";
import { createProductWithAnalysisJob } from "@ipig/db/product-queries";
import { createQueuedReference } from "@ipig/db/reference-queries";
import { seedDefaultCategories } from "@ipig/db/seed/categories";
import { createStorage, objectKey } from "@ipig/db/storage";
import { z } from "zod";
import { createJobHandler } from "../src/jobs.ts";

const manifestSchema = z.strictObject({
  brand: z.string().min(1),
  palette: z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/i)),
  products: z.array(z.string()).min(1).max(12),
  references: z.array(z.string()).min(1).max(12),
});
const runSchema = z.strictObject({ brandId: z.uuid(), batchId: z.uuid(), retryBatchId: z.uuid().optional() });
const { values } = parseArgs({ options: {
  manifest: { type: "string" }, run: { type: "string" }, live: { type: "boolean" },
  phase: { type: "string", default: "prepare" }, sku: { type: "string", multiple: true },
} });

async function main() {
  const phase = z.enum(["prepare", "analyze", "generate", "retry"]).parse(values.phase);
  if (phase === "retry" && !values.sku?.length) throw new Error("Pass each failed SKU with --sku to retry it once");
  if (!values.run) throw new Error("Pass --run with a local JSON state file");
  const runFile = resolve(values.run);
  const manifest = phase === "prepare" ? await loadManifest() : undefined;
  if (!values.live) {
    console.info({ phase, products: manifest?.products.length, references: manifest?.references.length, runFile, providerCalls: 0 });
    return;
  }
  if (process.env.CI || process.env.PROVIDER_MODE !== "codex") {
    throw new Error("Live evaluation requires a local session, PROVIDER_MODE=codex and the owner's approval and presence");
  }
  const configuration = envSchema.parse(process.env);
  const database = new URL(configuration.DATABASE_URL);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(database.hostname) || !database.pathname.startsWith("/ipig_eval_")) {
    throw new Error("Use a dedicated local PostgreSQL database named ipig_eval_… for the evaluation");
  }
  const environment = { ...process.env, PROVIDER_MODE: "codex", CODEX_CONCURRENCY: "1", OPENAI_API_KEY: undefined };
  const run = manifest ? { brandId: randomUUID(), batchId: randomUUID(), retryBatchId: randomUUID() }
    : runSchema.parse(JSON.parse(await readFile(runFile, "utf8")));
  const batchId = phase === "retry" ? run.retryBatchId ?? randomUUID() : run.batchId;
  const lock = createDatabaseClient(configuration.DATABASE_URL);
  const boss = createBoss(configuration.DATABASE_URL, { consumer: false });
  const { db, close } = openJobDatabase(configuration.DATABASE_URL);
  const handle = createJobHandler(db, environment, boss, { batchId, retry: phase === "retry" });

  try {
    await lock.connect();
    const { rows: [lease] } = await lock.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext('ipig Codex quality evaluation')) as locked",
    );
    if (!lease.locked) throw new Error("A quality evaluation is already running in this database");
    if (phase === "retry" && !run.retryBatchId) {
      await writeFile(runFile, JSON.stringify({ ...run, retryBatchId: batchId }));
    }
    await runMigrations(db);
    await boss.start();
    await createJobQueues(boss);
    if (manifest) {
      await mkdir(dirname(runFile), { recursive: true });
      await writeFile(runFile, JSON.stringify(run), { flag: "wx" });
      await seedDefaultCategories(db);
      await createBrand(db, { id: run.brandId, name: manifest.brand, palette: manifest.palette });
      const storage = createStorage(run.brandId, environment);
      try {
        for (const [kind, paths] of [["products", manifest.products], ["references", manifest.references]] as const) {
          for (const path of paths) {
            const id = randomUUID();
            const fileName = basename(path);
            const image = await storage.putImage({
              key: objectKey(run.brandId, kind, id, "source.jpg"),
              bytes: await readFile(path),
              contentType: "image/jpeg",
            });
            if (kind === "products") {
              await createProductWithAnalysisJob(db, boss, {
                brandId: run.brandId, productId: id, sku: basename(path, extname(path)), filename: fileName, image, provider: "codex",
              });
            } else {
              await createQueuedReference(db, boss, { brandId: run.brandId, id, fileName, image, provider: "codex" });
            }
          }
        }
      } finally {
        storage.close();
      }
    }
    if (phase === "prepare" || phase === "analyze") {
      console.info({ brandId: run.brandId });
      for (const name of ["analyze-product", "extract-recipe"] as const) {
        while (true) {
          const [job] = await boss.fetch(name);
          if (!job) break;
          const payload = z.object({ brandId: z.uuid(), provider: z.literal("codex") }).parse(job.data);
          if (payload.brandId !== run.brandId) throw new Error("A vision job belongs to another brand");
          await processJob(name, job);
        }
      }
      return;
    }

    const products = await db.query.products.findMany({
      where: (table, { eq }) => eq(table.brandId, run.brandId), columns: { id: true, sku: true },
    });
    const selected = values.sku?.length ? products.filter(({ sku }) => values.sku!.includes(sku)) : products;
    if (!selected.length || (values.sku?.length && selected.length !== new Set(values.sku).size)) {
      throw new Error("The selected SKUs must exist in the evaluation brand");
    }
    const productIds = selected.map(({ id }) => id);
    const planning = await getBatchPlanning(db, run.brandId, 1, productIds);
    const planned = new Set(planning?.plans.filter(({ plan }) => plan.variants.length).map(({ product }) => product.id));
    const missing = selected.filter(({ id }) => !planned.has(id));
    if (missing.length) throw new Error(`Confirm categories, targets and compatible references for ${missing.map(({ sku }) => sku).join(", ")}`);
    const started = await startPlannedBatch(
      db, boss, run.brandId, batchId,
      {
        name: phase === "retry" ? "Codex CLI quality evaluation retry" : "Codex CLI quality evaluation",
        productIds, variantsPerProduct: 1,
        primaryProvider: "codex", visionProvider: "codex", fallbackProvider: null,
      },
      { promptProfile: phase === "retry" ? "evaluation-tuned" : "standard" },
    );
    if (started.error) throw new Error(`Evaluation batch could not start: ${started.error}`);
    console.info({ brandId: run.brandId, batchId });
    while (true) {
      const detail = await getBatchDetails(db, run.brandId, batchId);
      if (!detail || detail.batch.status === "canceled" || detail.batch.status === "paused") break;
      const [qc] = await boss.fetch("qc-variant");
      if (qc) {
        await processJob("qc-variant", qc);
        continue;
      }
      const [generation] = await boss.fetch("generate-variant");
      if (!generation) break;
      await processJob("generate-variant", generation);
    }
    const detail = await getBatchDetails(db, run.brandId, batchId);
    console.info({ status: detail?.batch.status, variants: detail?.variants.length });
    if (detail?.batch.status !== "completed") throw new Error("The batch has unsettled jobs; inspect the queue before resuming");
  } finally {
    try {
      await boss.stop({ graceful: false });
    } finally {
      await Promise.all([close(), lock.end()]);
    }
  }

  async function processJob(name: Parameters<typeof handle>[0], job: { id: string; data: unknown }) {
    const started = performance.now();
    try {
      await handle(name, job);
    } catch (error) {
      await boss.fail(name, job.id);
      throw error;
    }
    await boss.complete(name, job.id);
    console.info({ name, id: job.id, elapsedSeconds: Math.round((performance.now() - started) / 1000) });
  }
}

async function loadManifest() {
  if (!values.manifest) throw new Error("Pass --manifest with the owner's approved input files");
  const manifestPath = resolve(values.manifest);
  const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")));
  const inputs = (files: string[]) => files.map((file) => {
    if (!/\.jpe?g$/i.test(file)) throw new Error(`The evaluation manifest requires JPEG inputs: ${file}`);
    return resolve(dirname(manifestPath), file);
  });
  const products = inputs(manifest.products);
  const references = inputs(manifest.references);
  await Promise.all([...products, ...references].map((file) => readFile(file)));
  return { ...manifest, products, references };
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
