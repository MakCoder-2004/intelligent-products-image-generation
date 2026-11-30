import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createBaseDocument } from "@ipig/canvas/schema";
import { createTemplate } from "@ipig/canvas/templates";
import { envSchema } from "@ipig/core";
import { createDatabaseClient, schema } from "@ipig/db";
import { getCanvasDesign, openCanvasDesign } from "@ipig/db/canvas-queries";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import { reserveSpend } from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import { objectKey } from "@ipig/db/storage";
import {
  addTemplate,
  completeTemplateItem,
  enqueueTemplateApplication,
  getTemplateApplication,
  listTemplateResults,
  undoTemplateApplication,
} from "@ipig/db/template-queries";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { createJobHandler } from "../jobs.ts";

it("enforces batch eligibility and live authorization and guards bulk undo by edit status", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const url = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const admin = createDatabaseClient(url);
  const name = `ipig_template_${randomUUID().replaceAll("-", "")}`;
  const target = new URL(url);
  target.pathname = `/${name}`;
  await admin.connect();
  try {
    await admin.query(`create database "${name}"`);
    const { db, close } = openJobDatabase(target.href);
    const boss = createBoss(target.href, { consumer: false });
    try {
      await runMigrations(db);
      await boss.start();
      await createJobQueues(boss);

      const brand = randomUUID();
      const product = randomUUID();
      const reference = randomUUID();
      const batch = randomUUID();
      const variant = randomUUID();
      const attempt = randomUUID();
      const templateId = randomUUID();
      const key = objectKey(brand, "variants", attempt, "original.png");
      const info = { key, contentType: "image/png", size: 100, width: 1080, height: 1350 };
      const image = { ...info, thumbnail: { ...info, key: objectKey(brand, "variants", attempt, "thumb.webp") } };
      const document = createBaseDocument(key);
      await db.insert(schema.brands).values({ id: brand, name: "Template tests" });
      await db.insert(schema.products).values({ id: product, brandId: brand, sku: "RING", image });
      await db.insert(schema.references).values({ id: reference, brandId: brand, fileName: "ring.png", image });
      await db.insert(schema.batches).values({
        id: batch, brandId: brand, status: "completed", variantsPerProduct: 1,
        primaryProvider: "codex", visionProvider: "codex",
      });
      await db.insert(schema.batchProducts).values({ brandId: brand, batchId: batch, productId: product });
      await db.insert(schema.variants).values({
        id: variant, batchId: batch, productId: product, referenceId: reference,
        position: 1, status: "completed", promptSnapshot: "Ring",
      });
      await db.insert(schema.attempts).values({
        id: attempt, variantId: variant, provider: "codex", model: "fake",
        estimatedCostUsd: "0", status: "succeeded", output: image,
      });
      await db.update(schema.variants).set({ selectedAttemptId: attempt }).where(eq(schema.variants.id, variant));
      const designId = await openCanvasDesign(db, { key, attempt: { id: attempt, variantId: variant } });
      await addTemplate(db, brand, { id: templateId, name: "Ring", document: createTemplate(document, {}), previewKey: key });

      type Scope = Parameters<typeof enqueueTemplateApplication>[2]["scope"];
      const whole: Scope = { type: "batch", batchId: batch };
      const enqueue = (scope: Scope) => enqueueTemplateApplication(db, boss, {
        id: randomUUID(), brandId: brand, templateId, scope,
      });
      const setBatchStatus = (status: typeof schema.batches.$inferSelect.status) =>
        db.update(schema.batches).set({ status }).where(eq(schema.batches.id, batch));
      const handle = (mode: string, applicationId: string, id: string) =>
        createJobHandler(db, {
          ...process.env, PROVIDER_MODE: mode, OPENAI_API_KEY: undefined, CODEX_BIN: "missing-codex",
        })(
          "apply-template", { id, data: { source: "template", applicationId } },
        );

      const live = (await enqueue(whole))!;
      const [liveItem] = await listTemplateResults(db, live);
      for (const [mode, provider] of [["real", "codex"], ["codex", "codex"], ["openai", "openai"]] as const) {
        await db.update(schema.batches).set({ visionProvider: provider }).where(eq(schema.batches.id, batch));
        await expect(handle(mode, live, liveItem.id)).rejects.toMatchObject({ kind: "BillingError" });
      }
      expect(await db.select().from(schema.spendLedger)).toEqual([]);

      const before = (await getCanvasDesign(db, designId))!;
      for (const status of ["paused", "canceled"] as const) {
        const queued = (await enqueue(whole))!;
        const [item] = await listTemplateResults(db, queued);
        // Cached and uncached images both honor the worker's eligibility check.
        if (status === "canceled") await db.insert(schema.productLocations).values({
          attemptId: attempt, box: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 },
        });
        await setBatchStatus(status);
        expect(await enqueue(whole)).toBeUndefined();
        expect(await enqueue({ type: "filtered", filters: { batch, decision: "all" } })).toBeUndefined();
        expect(await enqueue({ type: "single", designId, revision: before.revision })).toBeUndefined();
        expect(await reserveSpend(db, {
          jobId: randomUUID(), batchId: batch, attemptId: attempt, attempt: 1,
          provider: "openai", model: "fake", estimatedCostUsd: "0.01", operation: "locate-product",
        })).toBe("batch_blocked");
        await handle("fake", queued, item.id);
        expect(await getTemplateApplication(db, brand, queued)).toMatchObject({
          status: "completed", done: 0, failed: 1,
        });
        await setBatchStatus("completed");
      }
      expect(await db.select().from(schema.spendLedger)).toEqual([]);

      for (const status of ["failed", "queued", "completed"] as const) {
        const beforeApply = (await getCanvasDesign(db, designId))!;
        const applicationId = (await enqueue(whole))!;
        const [item] = await listTemplateResults(db, applicationId);
        await completeTemplateItem(db, { applicationId, itemId: item.id, document });
        await db.insert(schema.canvasEditJobs).values({
          designId, revision: item.id, document, status,
          request: { operation: "relight", provider: "codex", instruction: "Warm light" },
        });
        expect(await undoTemplateApplication(db, brand, applicationId)).toBe(true);
        const [result] = await listTemplateResults(db, applicationId);
        const design = (await getCanvasDesign(db, designId))!;
        expect(result.status).toBe(status === "failed" ? "undone" : "kept");
        if (status === "failed") expect(design.currentVersion).toBe(beforeApply.currentVersion);
        else expect(design.revision).toBe(item.id);
      }
    } finally {
      await boss.stop();
      await close();
      await admin.query(`drop database "${name}" with (force)`);
    }
  } finally {
    await admin.end();
  }
}, 40_000);
