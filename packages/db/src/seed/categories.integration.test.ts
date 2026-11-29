import { envSchema, planVariants } from "@ipig/core";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import {
  archiveBrand,
  createAttempt,
  createBatch,
  createBrand,
  createDatabase,
  createDatabaseClient,
  createProduct,
  createReference,
  createVariant,
  getBrand,
  getPlannerCategoryRule,
  listActiveBrands,
  listBrandBatches,
  listBrandRecords,
  listBrandReviewImages,
  listCategories,
  listCategoryShotRules,
  listProducts,
  listReferences,
  schema,
  writeCategoryShotRules,
  type Database,
} from "../index.ts";
import { runMigrations } from "../migrations.ts";
import type { StoredImage } from "../storage.ts";
import { defaultCategories, seedDefaultCategories } from "./categories.ts";

async function withTestDatabase(verify: (db: Database) => Promise<void>) {
  if (existsSync(".env")) process.loadEnvFile();
  const { DATABASE_URL } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const admin = createDatabaseClient(DATABASE_URL);
  const name = `ipig_test_${randomUUID().replaceAll("-", "")}`;
  const testUrl = new URL(DATABASE_URL);
  testUrl.pathname = `/${name}`;

  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    try {
      const client = createDatabaseClient(testUrl.toString());
      try {
        await client.connect();
        const db = createDatabase(client);
        await runMigrations(db);
        await verify(db);
      } finally {
        await client.end();
      }
    } finally {
      await admin.query(`DROP DATABASE "${name}"`);
    }
  } finally {
    await admin.end();
  }
}

test("seeds eight categories and their rules once, and preserves edited rules used by the planner", async () => {
  await withTestDatabase(async (db) => {
    await seedDefaultCategories(db);
    const original = await listCategories(db);
    await seedDefaultCategories(db);
    const categories = await listCategories(db);

    expect(categories).toHaveLength(8);
    expect(categories.map(({ id }) => id)).toEqual(original.map(({ id }) => id));
    for (const expected of defaultCategories) {
      const category = categories.find(({ slug }) => slug === expected.slug);
      expect(category).toMatchObject({ nameAr: expected.nameAr, nameEn: expected.nameEn });
      if (!category) throw new Error(`Missing ${expected.slug}`);
      const rules = await listCategoryShotRules(db, category.id);
      expect(rules).toHaveLength(expected.rules.length);
      expect(rules).toEqual(
        expect.arrayContaining(
          expected.rules.map((rule) => expect.objectContaining({ ...rule, enabled: true })),
        ),
      );
    }

    const ring = categories.find(({ slug }) => slug === "ring");
    if (!ring) throw new Error("Missing ring");
    await writeCategoryShotRules(db, ring.id, [
      { shotType: "Actually worn", bodyPlacement: "index finger", props: ["linen"], enabled: true },
      { shotType: "Held", bodyPlacement: "thumb / forefinger", props: ["silk"], enabled: true },
      { shotType: "On finger", bodyPlacement: "finger", props: ["ceramic"], enabled: false },
    ]);
    await seedDefaultCategories(db);
    expect(await listCategoryShotRules(db, ring.id)).toHaveLength(3);
    const categoryRule = await getPlannerCategoryRule(db, "ring");
    expect(categoryRule).toEqual({
      category: "ring",
      shots: [
        {
          shotType: "Actually worn",
          allowedBodyPlacements: ["index finger"],
          preferredProps: ["linen"],
        },
        {
          shotType: "Held",
          allowedBodyPlacements: ["thumb", "forefinger"],
          preferredProps: ["silk"],
        },
      ],
    });
    if (!categoryRule) throw new Error("Missing planner rules");

    const recipe = {
      shotType: "Actually worn",
      bodyPlacement: "index finger",
      props: ["linen"],
      composition: "Centered",
      lighting: "Soft daylight",
    };
    const plan = planVariants({
      product: { id: "product", confirmedCategory: "ring", description: "A silver ring" },
      brand: { name: "Brand", palette: {} },
      references: [
        { id: "other-prop", categories: ["ring"], recipe: { ...recipe, props: ["ceramic"] } },
        { id: "old-shot", categories: ["ring"], recipe: { ...recipe, shotType: "On finger" } },
        {
          id: "wrong-placement",
          categories: ["ring"],
          recipe: { ...recipe, bodyPlacement: "thumb" },
        },
        { id: "match", categories: ["ring"], recipe },
      ],
      categoryRule,
      variantCount: 4,
    });
    expect(plan.variants.map(({ reference }) => reference.id)).toEqual(["match", "other-prop"]);
  });
}, 30_000);

async function createBrandRecords(db: Database, name: string) {
  const brand = await createBrand(db, { name });
  const image: StoredImage = {
    key: `${brand.id}/image`,
    contentType: "image/png",
    size: 1,
    width: 1,
    height: 1,
    thumbnail: {
      key: `${brand.id}/thumb`,
      contentType: "image/webp",
      size: 1,
      width: 1,
      height: 1,
    },
  };
  const product = await createProduct(db, { brandId: brand.id, sku: "same-sku", image });
  const reference = await createReference(db, { brandId: brand.id, image });
  const batch = await createBatch(
    db,
    {
      brandId: brand.id,
      primaryProvider: "openai",
      visionProvider: "openai",
      variantsPerProduct: 1,
    },
    [product.id],
  );
  const variant = await createVariant(db, {
    batchId: batch.id,
    productId: product.id,
    referenceId: reference.id,
    position: 0,
    promptSnapshot: "Test",
    status: "completed",
  });
  const attempt = await createAttempt(db, {
    variantId: variant.id,
    provider: "openai",
    model: "fake",
    estimatedCostUsd: "0",
    output: image,
    status: "succeeded",
  });
  await db
    .update(schema.variants)
    .set({ selectedAttemptId: attempt.id })
    .where(eq(schema.variants.id, variant.id));
  return { brand, product, batch, variant, reference };
}

test("limits downstream lists to the selected brand", async () => {
  await withTestDatabase(async (db) => {
    const first = await createBrandRecords(db, "First");
    const second = await createBrandRecords(db, "Second");
    for (const { brand, product, batch, variant, reference } of [first, second]) {
      expect((await listBrandRecords(db, brand.id, listProducts)).map(({ id }) => id)).toEqual([
        product.id,
      ]);
      expect((await listBrandRecords(db, brand.id, listBrandBatches)).map(({ id }) => id)).toEqual([
        batch.id,
      ]);
      expect(
        (await listBrandRecords(db, brand.id, listBrandReviewImages)).map(({ id }) => id),
      ).toEqual([variant.id]);
      expect((await listBrandRecords(db, brand.id, listReferences)).map(({ id }) => id)).toEqual([
        reference.id,
      ]);
    }
    expect(await listBrandRecords(db, undefined, listProducts)).toEqual([]);
    expect(await archiveBrand(db, first.brand.id)).toEqual({ id: first.brand.id });
    expect((await getBrand(db, first.brand.id))?.archivedAt).toBeInstanceOf(Date);
    expect(await archiveBrand(db, first.brand.id)).toBeUndefined();
    expect((await listActiveBrands(db)).map(({ id }) => id)).toEqual([second.brand.id]);
    expect(await listProducts(db, first.brand.id)).toHaveLength(1);
  });
}, 30_000);
