import { envSchema } from "@ipig/core";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { createDatabase, createDatabaseClient, listCategories, seedCategories } from "./index.ts";
import { runMigrations } from "./migrations.ts";

test("runs all migrations on a fresh Postgres database", async () => {
  if (existsSync(".env")) process.loadEnvFile();
  const { DATABASE_URL } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const name = `ipig_test_${randomUUID().replaceAll("-", "")}`;
  const testUrl = new URL(DATABASE_URL);
  testUrl.pathname = `/${name}`;

  const admin = createDatabaseClient(DATABASE_URL);
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    try {
      const client = createDatabaseClient(testUrl.toString());
      try {
        await client.connect();
        const db = createDatabase(client);
        await runMigrations(db);
        await runMigrations(db);

        const { rows } = await client.query<{ tablename: string }>(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
        );
        expect(rows.map(({ tablename }) => tablename).sort()).toEqual([
          "attempts",
          "batch_products",
          "batches",
          "brands",
          "categories",
          "category_shot_rules",
          "products",
          "provider_settings",
          "qc_results",
          "reference_categories",
          "references",
          "review_decisions",
          "spend_ledger",
          "style_recipes",
          "variants",
        ]);

        const seed = { slug: "test", nameAr: "اختبار", nameEn: "Test" };
        const [original] = await seedCategories(db, [seed]);
        await seedCategories(db, [{ ...seed, nameEn: "Updated" }]);
        expect(await listCategories(db)).toEqual([
          expect.objectContaining({ id: original.id, slug: "test", nameEn: "Updated" }),
        ]);
      } finally {
        await client.end();
      }
    } finally {
      await admin.query(`DROP DATABASE "${name}"`);
    }
  } finally {
    await admin.end();
  }
}, 30_000);
