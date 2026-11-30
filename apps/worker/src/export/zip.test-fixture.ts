import { envSchema, type ExportOptions } from "@ipig/core";
import { createDatabaseClient, schema } from "@ipig/db";
import { getBrandExport, requestExport } from "@ipig/db/export-queries";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import { runMigrations } from "@ipig/db/migrations";
import { createStorage, objectKey, thumbnailKey } from "@ipig/db/storage";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect } from "vitest";
import { createJobHandler } from "../jobs.ts";

export async function createExportFixture(
  cleanup: AsyncDisposableStack, count: number, bytes: Uint8Array<ArrayBuffer>,
  options: ExportOptions = { content: "original" },
) {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_export_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  const brandId = randomUUID();
  const storage = createStorage(brandId);
  cleanup.defer(() => storage.close());
  const admin = createDatabaseClient(databaseUrl);
  cleanup.defer(() => admin.end());
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  cleanup.defer(async () => { await admin.query(`DROP DATABASE "${name}"`); });

  const { db, close } = openJobDatabase(url.toString());
  cleanup.defer(close);
  const keys = new Set<string>();
  cleanup.defer(async () => {
    if (!keys.size) return;
    const rows = await db.select().from(schema.exports).where(eq(schema.exports.brandId, brandId));
    for (const { fileKey, stagingKey } of rows) {
      if (fileKey) keys.add(fileKey);
      if (stagingKey) keys.add(stagingKey);
    }
    await Promise.all([...keys].map((key) => storage.delete(key)));
  });
  const boss = createBoss(url.toString(), { consumer: false });
  cleanup.defer(() => boss.stop({ graceful: false }));

  await runMigrations(db);
  const batchId = randomUUID();
  const referenceId = randomUUID();
  const categoryId = randomUUID();
  const key = objectKey(brandId, "fixtures", referenceId, "source.png");
  keys.add(key);
  keys.add(thumbnailKey(key));
  const output = await storage.putImage({ key, bytes, contentType: "image/png" });
  await db.insert(schema.brands).values({ id: brandId, name: "Export test" });
  await db.insert(schema.categories).values({ id: categoryId, slug: "export-ring", nameAr: "خاتم", nameEn: "Ring" });
  await db.insert(schema.references).values({ id: referenceId, brandId, fileName: "Export reference", image: output });
  await db.insert(schema.batches).values({
    id: batchId, brandId, name: "Export batch", primaryProvider: "openai",
    visionProvider: "openai", variantsPerProduct: 1, status: "completed",
  });
  const fixtures = Array.from({ length: count }, (_, index) => ({
    productId: randomUUID(), variantId: randomUUID(), attemptId: randomUUID(),
    sku: `ITEM-${String(index + 1).padStart(3, "0")}`,
  }));
  await db.insert(schema.products).values(fixtures.map(({ productId, sku }) => ({ id: productId, sku, brandId, categoryId, image: output })));
  await db.insert(schema.batchProducts).values(fixtures.map(({ productId }) => ({ batchId, productId, brandId })));
  await db.insert(schema.variants).values(fixtures.map<typeof schema.variants.$inferInsert>(({ productId, variantId }) => ({
    id: variantId, batchId, productId, referenceId, position: 1, promptSnapshot: "Export fixture", status: "review",
  })));
  await db.insert(schema.attempts).values(fixtures.map<typeof schema.attempts.$inferInsert>(({ variantId, attemptId }) => ({
    id: attemptId, variantId, provider: "openai", model: "fake-image", estimatedCostUsd: "0.050000",
    status: "succeeded", number: 1, output,
  })));
  await db.execute(sql`
    update variants as v set selected_attempt_id = a.id
    from attempts as a where a.variant_id = v.id and v.batch_id = ${batchId}
  `);
  await db.insert(schema.qcResults).values(fixtures.map<typeof schema.qcResults.$inferInsert>(({ attemptId }) => ({ attemptId, status: "passed" })));
  await db.insert(schema.reviewDecisions).values(fixtures.map<typeof schema.reviewDecisions.$inferInsert>(({ variantId, attemptId }) => ({
    variantId, attemptId, action: "approve",
  })));
  await boss.start();
  await createJobQueues(boss);
  const exportId = randomUUID();
  expect(await requestExport(db, boss, brandId, exportId, { kind: "batch", batchId }, options)).toBe(exportId);
  const environment = { ...process.env, PROVIDER_MODE: "fake" };
  const [job] = await boss.fetch("export-zip");
  expect(job.id).toBe(exportId);
  return {
    db, boss, brandId, fixtures, job, storage, keys, output,
    dispatch: () => createJobHandler(db, environment, boss)("export-zip", job),
    readJob: () => getBrandExport(db, brandId, exportId),
  };
}
