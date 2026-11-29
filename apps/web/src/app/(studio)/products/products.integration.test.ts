import { envSchema, productCategorySchema } from "@ipig/core";
import { createBrand, createDatabaseClient, getSpendEntry, listProducts } from "@ipig/db";
import { createBoss, createJobQueues, openJobDatabase } from "@ipig/db/jobs";
import { spendKey } from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import {
  confirmProductSuggestions,
  getBrandProduct,
  listBatchEligibleProducts,
  retryProductAnalysis,
  saveProductDetails,
  setProductCategory,
} from "@ipig/db/product-queries";
import { defaultCategories, seedDefaultCategories } from "@ipig/db/seed/categories";
import { createStorage } from "@ipig/db/storage";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { sampleSourcePng } from "../../../../../../packages/canvas/src/samples.ts";
import { createJobHandler, registerJobWorkers } from "../../../../../worker/src/jobs.ts";
import { uploadProduct } from "./product-upload.ts";

test("uploads, analyzes and confirms products through the brand and target gates", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PROVIDER_MODE: "fake",
    FAKE_PROVIDER_SCENARIO: "ok",
  };
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(env.DATABASE_URL);
  const name = `ipig_test_${randomUUID().replaceAll("-", "")}`;
  const testUrl = new URL(databaseUrl);
  testUrl.pathname = `/${name}`;
  const admin = createDatabaseClient(databaseUrl);
  const url = testUrl.toString();
  const { db, close } = openJobDatabase(url);
  const boss = createBoss(url, { consumer: false });
  const brandId = randomUUID();
  const otherBrand = randomUUID();
  const storage = createStorage(brandId);
  const supported = Array.from({ length: 100 }, () => randomUUID());
  const unsupported = randomUUID();
  const ambiguous = randomUUID();
  const createdDatabase = await admin
    .connect()
    .then(() => admin.query(`CREATE DATABASE "${name}"`));
  expect(createdDatabase.command).toBe("CREATE");

  try {
    await runMigrations(db);
    await Promise.all([
      createBrand(db, { id: brandId, name: "Products fixture" }),
      createBrand(db, { id: otherBrand, name: "Other fixture" }),
    ]);
    await seedDefaultCategories(db);
    expect(new Set(defaultCategories.map(({ slug }) => slug))).toEqual(
      new Set(productCategorySchema.options),
    );
    await boss.start();
    await createJobQueues(boss);
    const bytes = Buffer.from(sampleSourcePng, "base64");
    const upload = (productId: string, filename: string) =>
      uploadProduct(db, boss, { brandId, productId, filename, bytes, provider: "codex" });
    for (let i = 0; i < supported.length; i += 4) {
      await Promise.all(
        supported.slice(i, i + 4).map((id, offset) => {
          const index = i + offset;
          return upload(id, index < 2 ? "ring.png" : `ring-${index}.png`);
        }),
      );
    }
    await Promise.all([
      upload(unsupported, "test-unsupported.png"),
      upload(ambiguous, "test-ambiguous.png"),
      upload(supported[0], "ring.png"),
    ]);
    const rows = await listProducts(db, brandId);
    expect(rows).toHaveLength(102);
    expect(new Set(rows.map(({ sku }) => sku)).size).toBe(102);
    expect(rows.filter(({ sku }) => sku === "ring")).toHaveLength(1);
    const original = await storage.get(rows[0].image.key);
    expect(original.contentType).toBe("image/png");
    expect(Buffer.from(original.bytes)).toEqual(bytes);
    expect(await listBatchEligibleProducts(db, brandId)).toEqual([]);
    for (const row of rows) {
      expect(await boss.getJobById("analyze-product", row.id)).toMatchObject({
        state: "created",
        data: { source: "product", brandId, productId: row.id, provider: "codex" },
      });
    }

    const replayId = supported[1];
    const replayJob = {
      id: replayId,
      data: { source: "product", brandId, productId: replayId, provider: "codex" },
    };
    const unavailableStorage = createJobHandler(db, { ...env, S3_ENDPOINT: "http://127.0.0.1:1" });
    await expect(unavailableStorage("analyze-product", replayJob)).rejects.toThrow();
    expect(await getSpendEntry(db, spendKey(replayId, 1))).toBeUndefined();
    await createJobHandler(db, env)("analyze-product", replayJob);
    const client = createDatabaseClient(url);
    await client.connect();
    try {
      await client.query("update products set attributes = $2 where id = $1", [
        replayId,
        { status: "queued", jobId: replayId, filename: "ring.png" },
      ]);
      await unavailableStorage("analyze-product", replayJob);
      expect(await getBrandProduct(db, brandId, replayId)).toMatchObject({
        attributes: { status: "completed" },
      });
      expect(await getSpendEntry(db, spendKey(replayId, 2))).toBeUndefined();
    } finally {
      await client.end();
    }

    await registerJobWorkers(boss, db, env);
    const poll = { timeout: 30_000, interval: 100 };
    await expect
      .poll(
        async () =>
          (await listProducts(db, brandId)).filter(
            ({ attributes }) => "status" in attributes && attributes.status === "completed",
          ).length,
        poll,
      )
      .toBe(102);
    expect(await getBrandProduct(db, brandId, unsupported)).toMatchObject({
      categoryId: null,
      suggestedCategoryId: null,
      attributes: {
        analysis: { target: { ambiguous: false }, category: { suggested: "unsupported" } },
      },
    });
    expect(await getBrandProduct(db, brandId, ambiguous)).toMatchObject({
      categoryId: null,
      suggestedCategoryId: null,
      categoryConfidence: 0.5,
      attributes: {
        analysis: { target: { ambiguous: true }, category: { suggested: "uncertain" } },
      },
    });
    expect(await listBatchEligibleProducts(db, brandId)).toEqual([]);
    expect(await confirmProductSuggestions(db, otherBrand, { ids: supported })).toBe(0);
    expect(await setProductCategory(db, brandId, ambiguous, "ring")).toBe(false);
    expect(
      await confirmProductSuggestions(db, brandId, {
        ids: [...supported.slice(0, 40), unsupported, ambiguous],
      }),
    ).toBe(40);
    expect(await confirmProductSuggestions(db, brandId, { highConfidence: true })).toBe(60);
    expect(await listBatchEligibleProducts(db, otherBrand)).toEqual([]);
    const eligible = await listBatchEligibleProducts(db, brandId);
    expect(eligible.map(({ id }) => id).sort()).toEqual([...supported].sort());
    await saveProductDetails(db, brandId, supported[0], {
      sku: "RING-EDIT",
      attributes: {
        metalColor: "Silver-toned",
        stones: [{ type: null, color: "Blue", count: null }],
        style: null,
        dominantColors: ["Silver"],
        description: "Edited observation",
      },
    });
    const rerun = createJobHandler(db, { ...env, FAKE_PROVIDER_SCENARIO: "invalid_json" });
    await rerun("analyze-product", {
      id: supported[0],
      data: { source: "product", brandId, productId: supported[0], provider: "codex" },
    });
    expect(await getSpendEntry(db, spendKey(supported[0], 1))).toMatchObject({
      status: "recorded",
    });
    expect(await getSpendEntry(db, spendKey(supported[0], 2))).toBeUndefined();
    expect(await setProductCategory(db, brandId, supported[0], "brooch")).toBe(true);
    expect(await listBatchEligibleProducts(db, brandId)).toContainEqual(
      expect.objectContaining({
        sku: "RING-EDIT",
        observation: expect.objectContaining({
          confirmedCategory: "brooch",
          metalColor: "Silver-toned",
          description: "Edited observation",
        }),
      }),
    );

    await saveProductDetails(db, brandId, ambiguous, {
      sku: "test-ambiguous",
      resolvedTarget: "The wide bangle beside the foreground ring",
    });
    expect(await listBatchEligibleProducts(db, brandId)).toHaveLength(100);
    expect(await setProductCategory(db, brandId, ambiguous, "ring")).toBe(true);
    expect(await listBatchEligibleProducts(db, brandId)).toContainEqual(
      expect.objectContaining({
        id: ambiguous,
        observation: expect.objectContaining({
          targetNeedsConfirmation: false,
          targetDescription: "The wide bangle beside the foreground ring",
        }),
      }),
    );

    await boss.stop({ graceful: true });
    const failingBoss = createBoss(url, { consumer: false });
    try {
      const invalid = randomUUID();
      await failingBoss.start();
      await uploadProduct(db, failingBoss, {
        brandId,
        productId: invalid,
        filename: "invalid.png",
        bytes,
        provider: "codex",
      });
      await registerJobWorkers(failingBoss, db, { ...env, FAKE_PROVIDER_SCENARIO: "invalid_json" });
      await expect
        .poll(() => getBrandProduct(db, brandId, invalid), poll)
        .toMatchObject({ attributes: { status: "failed", provider: "codex" } });
      await failingBoss.stop({ graceful: true });
      await boss.start();
      expect(await retryProductAnalysis(db, boss, otherBrand, invalid)).toBe(false);
      expect(await retryProductAnalysis(db, boss, brandId, invalid)).toBe(true);
      expect(await retryProductAnalysis(db, boss, brandId, invalid)).toBe(false);
      const retried = await getBrandProduct(db, brandId, invalid);
      if (!retried || !("status" in retried.attributes) || retried.attributes.status !== "queued") {
        throw new Error("Expected a queued retry");
      }
      expect(retried.attributes.jobId).not.toBe(invalid);
      expect(await boss.getJobById("analyze-product", retried.attributes.jobId)).toMatchObject({
        data: { source: "product", brandId, productId: invalid, provider: "codex" },
      });
      await createJobHandler(db, env)("analyze-product", {
        id: retried.attributes.jobId,
        data: { source: "product", brandId, productId: invalid, provider: "codex" },
      });
      expect(await getBrandProduct(db, brandId, invalid)).toMatchObject({
        attributes: { status: "completed", filename: "invalid.png" },
      });
    } finally {
      await failingBoss.stop({ graceful: false });
    }
  } finally {
    await boss.stop({ graceful: false });
    try {
      const rows = await listProducts(db, brandId);
      await Promise.all(
        rows.flatMap(({ image }) => [
          storage.delete(image.key),
          storage.delete(image.thumbnail.key),
        ]),
      );
    } finally {
      storage.close();
      try {
        await close();
        await admin.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.end();
      }
    }
  }
}, 65_000);
