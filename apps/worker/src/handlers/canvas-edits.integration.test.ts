import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { sampleSourcePng } from "@ipig/canvas/samples";
import { envSchema } from "@ipig/core";
import { createDatabaseClient, getSpendEntry } from "@ipig/db";
import {
  getCanvasDesign,
  getCanvasEditJob,
  getCanvasEditStatus,
  listCanvasVersions,
  openCanvasDesign,
  queueCanvasEdit,
  updateCanvasDesign,
} from "@ipig/db/canvas-queries";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import {
  getProviderBudget,
  reconcileReservations,
  setProviderBudgetCap,
  spendKey,
} from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import { createStorage, objectKey } from "@ipig/db/storage";
import { createProviderRegistry, RateLimited } from "@ipig/providers";
import { asc, eq } from "drizzle-orm";
import sharp from "sharp";
import { expect, test as base } from "vitest";
import { providerSettings, spendLedger } from "../../../../packages/db/src/schema.ts";
import { createJobHandler, registerJobWorkers } from "../jobs.ts";
import { handleCanvasEdit } from "./canvas-edits.ts";

const test = base.extend<{
  canvas: {
    db: ReturnType<typeof openJobDatabase>["db"];
    boss: ReturnType<typeof createBoss>;
    brand: string;
    storage: ReturnType<typeof createStorage>;
    source: string;
    original: Buffer;
    track: (key: string) => string;
  };
}>({
  // eslint-disable-next-line no-empty-pattern -- Vitest requires a destructured fixture argument.
  canvas: async ({}, use) => {
    if (existsSync(".env")) process.loadEnvFile();
    const url = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
    const admin = createDatabaseClient(url);
    const name = `ipig_canvas_${randomUUID().replaceAll("-", "")}`;
    await admin.connect();
    await admin.query(`create database "${name}"`);
    const target = new URL(url);
    target.pathname = `/${name}`;
    const { db, close } = openJobDatabase(target.toString());
    const boss = createBoss(target.toString(), { consumer: false });
    const brand = randomUUID();
    const storage = createStorage(brand);
    const source = objectKey(brand, "products", randomUUID(), "original.png");
    const keys = [source];
    let started = false;
    try {
      await runMigrations(db);
      await boss.start();
      started = true;
      await createJobQueues(boss);
      const original = Buffer.from(sampleSourcePng, "base64");
      await storage.put(source, original, "image/png");
      await use({
        db,
        boss,
        brand,
        storage,
        source,
        original,
        track: (key) => {
          keys.push(key);
          return key;
        },
      });
    } finally {
      try {
        if (started) await boss.stop();
        for (const key of keys) await storage.delete(key);
      } finally {
        storage.close();
        await close();
        try {
          await admin.query(`drop database "${name}" with (force)`);
        } finally {
          await admin.end();
        }
      }
    }
  },
});

test("a masked fake edit persists a restorable QC-failed version and charges each call once", async ({
  canvas: { db, boss, brand, storage, source, original, track },
}) => {
  const job = randomUUID();
  const env = { ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "qc_fail_rate:1" };
  await registerJobWorkers(boss, db, env);
  const designId = await openCanvasDesign(db, { key: source });
  const mask = track(objectKey(brand, "canvas-edits", designId, `mask-${job}.png`));
  const result = track(objectKey(brand, "canvas-edits", job, "result-1.png"));
  const design = (await getCanvasDesign(db, designId))!;
  const layer = {
    id: "heading" as const,
    type: "text" as const,
    text: "خاتم",
    fontFamily: "Tajawal",
    x: 0.1,
    y: 0.1,
    width: 0.7,
    height: 0.2,
    fontSize: 0.05,
    color: "#333333",
    direction: "rtl" as const,
    rotation: 0,
    hidden: false,
    visible: true,
    locked: false,
    flipX: false,
    flipY: false,
    scale: 1,
    opacity: 1,
    blendMode: "source-over" as const,
    weight: "normal" as const,
    align: "start" as const,
    letterSpacing: 0,
    lineHeight: 1.2,
    shadow: null,
    outline: null,
    gradient: null,
    curve: { radius: 0.25, angle: 0 },
  };
  const revision = randomUUID();
  const saved = await updateCanvasDesign(db, designId, {
    action: "save",
    revision,
    expectedRevision: design.revision,
    document: { ...design.document, layers: [layer] },
  });
  expect(saved.status).toBe("ok");
  const alpha = await sharp({
    create: { width: 8, height: 10, channels: 4, background: "#ffffff" },
  })
    .composite([
      {
        input: Buffer.from([255, 255, 255, 255]),
        raw: { width: 1, height: 1, channels: 4 },
        blend: "dest-out",
        left: 0,
        top: 0,
      },
    ])
    .png()
    .toBuffer();
  expect(
    await queueCanvasEdit(
      db,
      boss,
      {
        id: job,
        designId,
        revision,
        scope: brand,
        request: {
          provider: "openai",
          operation: "edit",
          instruction: "Lighten the backdrop",
          mask: { key: mask, bounds: { x: 0, y: 0, width: 1 / 8, height: 1 / 10 } },
        },
      },
      async () => {
        await storage.put(mask, alpha, "image/png");
      },
    ),
  ).toMatchObject({ status: "queued" });
  await expect
    .poll(() => getCanvasEditStatus(db, designId, job), { timeout: 10_000 })
    .toMatchObject({ status: "completed", error: null });
  expect(await getCanvasEditJob(db, designId, job)).toMatchObject({
    version: 2,
    outputKey: result,
    provenance: {
      provider: "openai",
      qc: { status: "failed", reasons: [expect.any(String), expect.any(String)] },
    },
    quality: { passed: false, fidelity: { geometry: { status: "fail" } } },
  });
  const updated = (await getCanvasDesign(db, designId))!;
  expect(updated.document.layers).toEqual([layer]);
  expect(updated.document.baseImage.key).toBe(result);
  expect((await storage.get(result)).bytes).not.toEqual(original);
  expect(Buffer.from((await storage.get(source)).bytes)).toEqual(original);
  expect(await getSpendEntry(db, spendKey(job, 1))).toMatchObject({
    status: "recorded",
    operation: "canvas-ai-edit",
  });
  const after = await getProviderBudget(db, "openai");
  expect(after.spentMicros).toBeGreaterThan(0);
  expect(after.reservedMicros).toBe(0);
  await createJobHandler(
    db,
    env,
    boss,
  )("canvas-ai-edit", { id: job, data: { source: "canvas", designId } });
  expect(await getProviderBudget(db, "openai")).toEqual(after);

  expect(
    await updateCanvasDesign(db, designId, {
      action: "restore",
      version: 1,
      revision: randomUUID(),
      expectedRevision: updated.revision,
      document: updated.document,
    }),
  ).toMatchObject({ status: "ok", document: { baseImage: { key: source }, layers: [layer] } });
  expect(await listCanvasVersions(db, designId, 3)).toMatchObject([
    { number: 2, provenance: { provider: "openai", qc: { status: "failed" } } },
    { number: 1 },
  ]);
}, 30_000);

test("a capped canvas edit falls back with a QC hold and resumes interrupted QC after reconciliation", async ({
  canvas: { db, boss, brand, source, track },
}) => {
  const id = randomUUID();
  const designId = await openCanvasDesign(db, { key: source });
  const design = (await getCanvasDesign(db, designId))!;
  track(objectKey(brand, "canvas-edits", id, "result-4.png"));
  // Credits can fit the image or QC on its own. Codex can fit both calls exactly.
  await setProviderBudgetCap(db, "openai", "0.110000");
  await db.insert(providerSettings).values({
    provider: "codex",
    enabled: true,
    budgetCapUsd: "0.040000",
    estimatedImageCostUsd: "0.030000",
    estimatedVisionCostUsd: "0.010000",
  });
  expect(
    await queueCanvasEdit(db, boss, {
      id,
      designId,
      revision: design.revision,
      scope: brand,
      request: { provider: "openai", operation: "relight", instruction: "Warm the light" },
    }),
  ).toMatchObject({ status: "queued" });

  const otherSource = objectKey(brand, "products", randomUUID(), "original.png");
  const otherDesignId = await openCanvasDesign(db, { key: otherSource });
  const otherDesign = (await getCanvasDesign(db, otherDesignId))!;
  expect(
    await queueCanvasEdit(
      db,
      boss,
      {
        id,
        designId: otherDesignId,
        revision: otherDesign.revision,
        scope: brand,
        request: {
          provider: "openai",
          operation: "edit",
          instruction: "Lighten the backdrop",
          mask: {
            key: objectKey(brand, "canvas-edits", otherDesignId, `mask-${id}.png`),
            bounds: { x: 0, y: 0, width: 0.2, height: 0.2 },
          },
        },
      },
      async () => {
        throw new Error("A duplicate job ID must be rejected before mask upload");
      },
    ),
  ).toBe("conflict");

  const qcRows = () =>
    db
      .select()
      .from(spendLedger)
      .where(eq(spendLedger.operation, "canvas-fidelity-qc"))
      .orderBy(asc(spendLedger.idempotencyKey));
  const environment = { ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" };
  const fake = createProviderRegistry(environment);
  const dispatched: string[] = [];
  const interruption = new Error("Interrupted after dispatching QC retry");
  let interrupted = false;
  const registry: typeof fake = {
    ...fake,
    getAdapter(settings) {
      const adapter = fake.getAdapter(settings);
      return {
        ...adapter,
        async generate(request, context) {
          dispatched.push(settings.id);
          expect(await qcRows()).toMatchObject([
            {
              provider: "codex",
              status: "reserved",
              estimatedCostUsd: "0.010000",
              outcome: { qc_held: true, image_job_id: id },
            },
          ]);
          expect(await getProviderBudget(db, "codex")).toMatchObject({ reservedMicros: 40_000 });
          return adapter.generate(request, context);
        },
        async analyze(request, context) {
          if (context.attempt === 1) throw new RateLimited("Retry fidelity QC");
          if (!interrupted) {
            interrupted = true;
            throw interruption;
          }
          return adapter.analyze(request, context);
        },
      };
    },
  };
  const run = () => handleCanvasEdit({ db, registry, environment }, designId, { id });
  await expect(run()).rejects.toBe(interruption);
  expect(dispatched).toEqual(["codex"]);
  expect(await getSpendEntry(db, spendKey(id, 1))).toMatchObject({
    provider: "openai",
    status: "released",
    operation: "canvas-ai-edit",
    outcome: null,
  });
  expect(await getSpendEntry(db, spendKey(id, 4))).toMatchObject({
    provider: "codex",
    status: "recorded",
    operation: "canvas-ai-edit",
    outcome: { ok: true },
  });
  const [first, retry] = await qcRows();
  expect(first).toMatchObject({
    status: "released",
    outcome: { kind: "RateLimited", image_job_id: id },
  });
  expect(retry).toMatchObject({
    status: "reserved",
    outcome: { dispatched: true, image_job_id: id },
  });
  await reconcileReservations(db, new Date(Date.now() + 1000));
  expect(await getSpendEntry(db, retry.idempotencyKey)).toEqual(retry);
  await expect(run()).resolves.toEqual({ version: 2 });
  expect(dispatched).toEqual(["codex"]);
  expect(await getSpendEntry(db, retry.idempotencyKey)).toMatchObject({
    provider: "codex",
    status: "recorded",
    outcome: { ok: true, image_job_id: id },
  });
  expect(await getProviderBudget(db, "codex")).toMatchObject({
    reservedMicros: 0,
    spentMicros: 40_000,
  });
});
