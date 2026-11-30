import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { sampleSourcePng } from "@ipig/canvas/samples";
import { envSchema, referenceRecipeSchema } from "@ipig/core";
import {
  createBrand,
  createDatabase,
  createDatabaseClient,
  createReference,
  getSpendEntry,
  seedCategories,
} from "@ipig/db";
import { spendKey } from "@ipig/db/ledger";
import { runMigrations } from "@ipig/db/migrations";
import { listReferenceLibrary } from "@ipig/db/reference-queries";
import { createStorage, objectKey } from "@ipig/db/storage";
import { createProviderRegistry, type ProviderAdapter } from "@ipig/providers";
import { expect, test } from "vitest";
import { extractReferenceRecipe } from "./references.ts";

test("keeps a valid reference recipe when the model suggests tags outside the catalog", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const admin = createDatabaseClient(databaseUrl);
  const database = `ipig_reference_${randomUUID().replaceAll("-", "")}`;
  const target = new URL(databaseUrl);
  target.pathname = `/${database}`;
  const client = createDatabaseClient(target.href);
  const db = createDatabase(client);
  const brandId = randomUUID();
  const storage = createStorage(brandId);
  const key = objectKey(brandId, "references", randomUUID(), "fixture.png");
  const fixture = referenceRecipeSchema.parse({
    shotType: "Flat lay",
    pose: null,
    bodyPlacement: null,
    composition: "Centered on plain paper",
    lighting: "Soft side light",
    lightingDirection: "Left",
    lightingQuality: "Diffuse",
    lightingTemperature: "Neutral",
    camera: { angle: "Top down", framing: "Close up", depthOfField: "Deep" },
    surface: "Matte paper",
    scene: "Plain studio backdrop",
    props: [],
    moodTags: ["quiet"],
    recolorSlots: [],
    suitableCategories: ["ring", "model-invented-category", "ring"],
    hasText: false,
    hasWatermark: false,
  });
  const settings = {
    id: "codex",
    enabled: true,
    concurrencyLimit: 1,
    imageModel: "fake-image",
    visionModel: "fake-vision",
    estimatedImageCostUsd: "0",
    estimatedVisionCostUsd: "0",
  } as const;
  const fake = createProviderRegistry({ PROVIDER_MODE: "fake" });
  const adapter: ProviderAdapter = {
    ...fake.getAdapter(settings),
    async analyze({ schema }) {
      return schema.parse(fixture);
    },
  };
  const registry = { ...fake, getAdapter: () => adapter };

  await admin.connect();
  await admin.query(`create database "${database}"`);
  try {
    await client.connect();
    await runMigrations(db);
    const brand = await createBrand(db, { id: brandId, name: "Reference regression" });
    const object = await storage.put(key, Buffer.from(sampleSourcePng, "base64"), "image/png");
    const asset = { ...object, width: 1, height: 1 };
    for (const expected of [[], ["ring"]]) {
      if (expected.length)
        await seedCategories(db, [{ slug: "ring", nameEn: "Ring", nameAr: "Ring" }]);
      const jobId = randomUUID();
      const row = await createReference(db, {
        brandId: brand.id,
        image: { ...asset, thumbnail: asset },
        extractionJobId: jobId,
        extractionProvider: "codex",
      });
      await extractReferenceRecipe(
        db,
        registry,
        settings,
        {
          jobId,
          attempt: 1,
          operation: "extract-recipe",
          provider: "codex",
          model: settings.visionModel,
          estimatedCostUsd: settings.estimatedVisionCostUsd,
          acquireSlot: () => registry.acquireSlot(settings),
        },
        { source: "reference", brandId, referenceId: row.id, provider: "codex" },
      );
      const entry = (await listReferenceLibrary(db, brandId)).find(
        ({ reference }) => reference.id === row.id,
      );
      expect(entry).toMatchObject({
        reference: { extractionStatus: "completed" },
        categories: expected,
        styleRecipe: { recipe: { composition: fixture.composition }, model: settings.visionModel },
      });
      expect(await getSpendEntry(db, spendKey(jobId, 1))).toMatchObject({ outcome: { ok: true } });
    }
  } finally {
    try {
      await storage.delete(key);
    } finally {
      storage.close();
      await client.end();
      try {
        await admin.query(`drop database "${database}"`);
      } finally {
        await admin.end();
      }
    }
  }
});
