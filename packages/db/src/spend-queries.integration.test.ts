import { envSchema } from "@ipig/core";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { batchFixture, removeBatchFixture } from "../../../apps/worker/src/handlers/batches.test-fixtures.ts";
import { createJobHandler } from "../../../apps/worker/src/jobs.ts";
import { startPlannedBatch } from "./batch-queries.ts";
import { getExportItems, getExportSummary } from "./export-queries.ts";
import { getReferenceFeedback } from "./feedback-queries.ts";
import { createDatabaseClient, schema } from "./index.ts";
import { createBoss, createJobQueues, openJobDatabase } from "./jobs.ts";
import { setProviderBudgetCap } from "./ledger.ts";
import { runMigrations } from "./migrations.ts";
import { getReviewQueue, saveReviewDecision } from "./review-queries.ts";
import { getSpendDashboard } from "./spend-queries.ts";

test("reconciles fake batch spend, quality and current review decisions", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const name = `ipig_spend_${randomUUID().replaceAll("-", "")}`;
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
    fixture = await batchFixture(db, "Spend integration", "#395560", 2);
    const { brandId, productInputs } = fixture;
    const batchId = randomUUID();
    await boss.start();
    await createJobQueues(boss);
    await setProviderBudgetCap(db, "openai", "100.000000");
    await startPlannedBatch(db, boss, brandId, batchId, {
      name: "Reconcile fake batch", productIds: [...productInputs.keys()], variantsPerProduct: 2,
      primaryProvider: "openai", fallbackProvider: "codex", visionProvider: "openai",
    });
    const dispatch = createJobHandler(db, {
      ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "quota_after:2",
    }, boss);
    for (const queue of ["generate-variant", "qc-variant"] as const) {
      for (let i = 0; i < 4; i++) {
        const [job] = await boss.fetch(queue);
        expect(job).toBeDefined();
        await dispatch(queue, job);
        await boss.complete(queue, job.id);
      }
    }
    const { items } = await getReviewQueue(db, brandId, { batch: batchId, decision: "pending" });
    expect(items).toHaveLength(4);
    const submit = (index: number, action: "approve" | "reject") => {
      const { id: variantId, attemptId } = items[index];
      const target = { variantId, attemptId, requestId: randomUUID() };
      return saveReviewDecision(db, async () => boss, brandId, action === "approve"
        ? { ...target, action } : { ...target, action, reason: "wrong_scale" });
    };
    expect(await submit(0, "approve")).toBe("saved");
    expect(await submit(0, "reject")).toBe("saved");
    expect(await submit(1, "approve")).toBe("saved");
    expect(await submit(2, "approve")).toBe("saved");
    await db.insert(schema.spendLedger).values({
      idempotencyKey: "unrecorded-reservation", status: "reserved", batchId,
      provider: "openai", model: "fake", operation: "generate-variant", estimatedCostUsd: "10",
    });

    const ledger = await db.select().from(schema.spendLedger).where(eq(schema.spendLedger.batchId, batchId));
    const recorded = ledger.filter(({ status }) => status === "recorded");
    const dashboard = await getSpendDashboard(db, "all");
    expect(dashboard.budget.capMicros).toBe(100_000_000);
    expect(dashboard.budget.reservedMicros).toBe(10_000_000);
    for (const provider of ["openai", "codex"] as const) {
      const spend = recorded.filter((entry) => entry.provider === provider)
        .reduce((total, row) => total + Number(row.actualCostUsd ?? row.estimatedCostUsd), 0);
      const images = items.filter((item) => item.provenance.provider === provider).length;
      const counts = dashboard.byProvider[provider];
      expect(images).toBeGreaterThan(0);
      expect(counts).toMatchObject({ images, qc: images, passed: images });
      expect(counts.cost).toBeCloseTo(spend, 6);
    }
    expect(dashboard.budget.spentMicros).toBe(Math.round(dashboard.byProvider.openai.cost * 1_000_000));
    expect(dashboard.visionCalls).toBe(recorded.filter(({ operation }) => operation === "qc-variant").length);
    expect(dashboard.byCategory).toHaveLength(2);
    expect(dashboard.byCategory.map(([, row]) => row)).toEqual(expect.arrayContaining([
      expect.objectContaining({ images: 2, qc: 2, passed: 2, reviewed: 2, approved: 1 }),
      expect.objectContaining({ images: 2, qc: 2, passed: 2, reviewed: 1, approved: 1 }),
    ]));
    const [rejectedVariant] = await db.select({ referenceId: schema.variants.referenceId })
      .from(schema.variants).where(eq(schema.variants.id, items[0].id));
    const feedback = await getReferenceFeedback(db, brandId);
    expect(feedback.byReference.get(rejectedVariant.referenceId)).toEqual({
      reviewed: 1, rejected: 1, topReasons: [{ reason: "wrong_scale", count: 1 }],
    });
    expect(feedback.byReferenceCategory).toContainEqual(expect.objectContaining({
      referenceId: rejectedVariant.referenceId, recipeId: expect.any(String), categoryId: expect.any(String),
      reviewed: 1, rejected: 1,
    }));
    expect([...feedback.byCategory.values()]).toContainEqual({
      reviewed: 2, rejected: 1, topReasons: [{ reason: "wrong_scale", count: 1 }],
    });
    const scope = { kind: "batch", batchId } as const;
    expect(await getExportSummary(db, brandId, scope)).toMatchObject({ count: 2, productCount: 2, pending: 1 });
    const exportItems = await getExportItems(db, brandId, scope);
    expect(exportItems.map(({ variantId }) => variantId)).toEqual([items[1].id, items[2].id]);
    expect(exportItems[0]).toMatchObject({
      approvedAt: expect.any(Date), attempts: items[1].provenance.attempts, qcStatus: "passed",
    });
    expect(await getExportItems(db, brandId, {
      kind: "selection", variantIds: [items[0].id, items[1].id, items[3].id],
    })).toEqual([exportItems[0]]);
    expect(await getExportItems(db, randomUUID(), scope)).toEqual([]);
  } finally {
    await boss.stop({ graceful: false });
    try {
      if (fixture) await removeBatchFixture(db, fixture);
    } finally {
      await close();
      try {
        await admin.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.end();
      }
    }
  }
}, 30_000);
