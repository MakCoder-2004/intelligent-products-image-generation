import { expect as baseExpect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import { registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import { sampleSourcePng } from "../../packages/canvas/src/samples.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { createDatabaseClient, listProducts } from "../../packages/db/src/index.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";
import { defaultCategories } from "../../packages/db/src/seed/categories.ts";
import { createStorage } from "../../packages/db/src/storage.ts";

// Each step re-renders the 100-product library, which takes several seconds on the dev server.
const expect = baseExpect.configure({ timeout: 15_000 });

test("bulk uploads products, reviews suggestions and saves a correction", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(120_000);
  if (existsSync(".env")) process.loadEnvFile();
  if (!baseURL) throw new Error("The Products golden path requires a base URL");
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const brandId = randomUUID();
  const client = createDatabaseClient(databaseUrl);
  const boss = createBoss(databaseUrl, { consumer: false });
  const { db, close } = openJobDatabase(databaseUrl);
  const storage = createStorage(brandId);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  await client.connect();
  try {
    await client.query("insert into brands (id, name) values ($1, $2)", [
      brandId,
      "Products golden path",
    ]);
    for (const { slug, nameAr, nameEn } of defaultCategories) {
      await client.query(
        "insert into categories (slug, name_ar, name_en) values ($1, $2, $3) on conflict (slug) do nothing",
        [slug, nameAr, nameEn],
      );
    }
    await boss.start();
    await createJobQueues(boss);
    await registerJobWorkers(boss, db, {
      ...process.env,
      PROVIDER_MODE: "fake",
      FAKE_PROVIDER_SCENARIO: "ok",
    });
    await context.addCookies([
      { name: "BRAND_ID", value: brandId, url: baseURL },
      { name: "NEXT_LOCALE", value: "ar", url: baseURL },
    ]);
    await page.goto("/products");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByLabel(ar.Products.visionProvider).selectOption("codex");
    const buffer = Buffer.from(sampleSourcePng, "base64");
    const filenames = [
      ...Array.from({ length: 100 }, (_, i) => `ring-${String(i + 1).padStart(3, "0")}.png`),
      "sample-unsupported.png",
      "sample-ambiguous.png",
    ];
    await page
      .locator('input[type="file"]')
      .setInputFiles(filenames.map((name) => ({ name, mimeType: "image/png", buffer })));
    const table = page.getByRole("table");
    await expect(table.getByRole("row")).toHaveCount(103, { timeout: 60_000 });
    await expect(table.getByText(ar.Products.statuses.suggested, { exact: true })).toHaveCount(
      100,
      { timeout: 60_000 },
    );
    const unsupported = table.getByRole("row").filter({ hasText: "sample-unsupported" });
    const ambiguous = table.getByRole("row").filter({ hasText: "sample-ambiguous" });
    await expect(unsupported.getByText(ar.Products.statuses.unsupported)).toBeVisible();
    await expect(unsupported.getByRole("checkbox")).toBeDisabled();
    await expect(unsupported.getByRole("combobox")).toBeEnabled();
    await expect(ambiguous.getByText(ar.Products.statuses.ambiguous)).toBeVisible();
    await expect(ambiguous.getByText(ar.Products.lowConfidence)).toBeVisible();
    await expect(ambiguous.getByRole("checkbox")).toBeDisabled();
    await expect(table.locator("td:nth-child(3)").getByText("خاتم", { exact: true })).toHaveCount(
      100,
    );
    const unsupportedPath = await unsupported.getByRole("link").getAttribute("href");
    const ambiguousPath = await ambiguous.getByRole("link").first().getAttribute("href");
    if (!unsupportedPath || !ambiguousPath) throw new Error("Missing product detail links");
    await page.goto(ambiguousPath);
    await expect(page.getByRole("heading", { name: "sample-ambiguous", exact: true })).toBeVisible();
    const target = page.getByLabel(ar.Products.chooseTarget);
    await expect(target).toHaveValue("");
    await target.selectOption({ label: ar.Products.describeTarget });
    await expect(page.getByLabel(ar.Products.targetDescription)).toBeEditable();
    const selectedPiece = "The wide bangle beside the foreground ring";
    await target.selectOption({ label: selectedPiece });
    await page.getByRole("button", { name: ar.Products.save, exact: true }).click();
    await expect(page.getByText(ar.Products.detailsSaved)).toBeVisible();
    await page.reload();
    await expect(page.getByText(ar.Products.targetConfirmed, { exact: false })).toContainText(
      selectedPiece,
    );
    await expect(target).toHaveCount(0);

    const markFailed = (path: string) =>
      client.query(
        `update products set attributes = jsonb_build_object(
          'jobId', attributes->>'jobId', 'filename', attributes->>'filename',
          'status', 'failed', 'provider', 'codex'
        ) where brand_id = $1 and id = $2`,
        [brandId, path.split("/").at(-1)],
      );
    await markFailed(unsupportedPath);
    await page.goto(unsupportedPath);
    await page.getByRole("button", { name: ar.Products.retryAnalysis, exact: true }).click();
    await expect(page.getByText(ar.Products.statuses.unsupported)).toBeVisible();
    await expect(page.getByRole("button", { name: ar.Products.retryAnalysis })).toHaveCount(0);

    await page.goto("/products");
    await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await markFailed(unsupportedPath);
    await page.reload();
    await expect(unsupported.getByText(en.Products.statuses.failed)).toBeVisible();
    await unsupported.getByRole("button", { name: en.Products.retryAnalysis, exact: true }).click();
    await expect(
      unsupported.getByRole("button", { name: en.Products.retryingAnalysis }),
    ).toHaveCount(0);
    await expect(unsupported.getByText(en.Products.statuses.unsupported)).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole("checkbox", { name: en.Products.selectAll }).check();
    await page.getByRole("button", { name: "Confirm selected (100)", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Confirmed 100 products." }),
    ).toBeVisible();
    const first = table.getByRole("row").filter({ has: page.getByText("ring-001", { exact: true }) });
    await expect(first.getByText("ring-001.png", { exact: true })).toHaveCount(0);
    await first.getByRole("combobox").selectOption("brooch");
    // The select shows the saved category after the 100-row list refreshes, which is slow under test load.
    await expect(first.getByRole("combobox")).toHaveValue("brooch", { timeout: 20_000 });
    await first.getByRole("link").click();
    await page.getByLabel(en.Products.sku, { exact: true }).fill("RING-EDITED");
    await page.getByLabel(en.Products.metalColor, { exact: true }).fill("Silver-toned");
    await page.getByRole("button", { name: en.Products.save }).click();
    await expect(page.getByText(en.Products.detailsSaved)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(en.Products.sku, { exact: true })).toHaveValue("RING-EDITED");
    await expect(page.getByLabel(en.Products.metalColor, { exact: true })).toHaveValue(
      "Silver-toned",
    );
    await expect(page.getByLabel(en.Workflow.product.categoryField)).toHaveValue("brooch");
    expect(browserErrors).toEqual([]);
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
      await client.query("delete from products where brand_id = $1", [brandId]);
      await client.query("delete from brands where id = $1", [brandId]);
    } finally {
      storage.close();
      await Promise.all([close(), client.end()]);
    }
  }
});

test("approves a new jewelry category, then reuses it for the next product", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  test.setTimeout(120_000);
  if (existsSync(".env")) process.loadEnvFile();
  if (!baseURL) throw new Error("The category workflow requires a base URL");
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const brandId = randomUUID();
  const client = createDatabaseClient(databaseUrl);
  const boss = createBoss(databaseUrl, { consumer: false });
  const { db, close } = openJobDatabase(databaseUrl);
  const storage = createStorage(brandId);
  const errors: string[] = [];
  const sku = (ordinal: string) => `studio-${ordinal}-earrings`;
  const row = (ordinal: string) => page.getByRole("row").filter({ hasText: sku(ordinal) });
  const buffer = Buffer.from(sampleSourcePng, "base64");
  const upload = (ordinal: string) => page.locator('input[type="file"]').setInputFiles({
    name: sku(ordinal) + ".png", mimeType: "image/png", buffer,
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await client.connect();
  let createdEarrings = false;
  let createdCuff = false;
  try {
    await client.query("insert into brands (id, name) values ($1, $2)", [brandId, "Jewelry studio"]);
    await boss.start();
    await createJobQueues(boss);
    await registerJobWorkers(boss, db, { ...process.env, PROVIDER_MODE: "fake" });
    await context.addCookies([
      { name: "BRAND_ID", value: brandId, url: baseURL },
      { name: "NEXT_LOCALE", value: "ar", url: baseURL },
    ]);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: ar.StudioOverview.recentBatches })).toBeVisible();
    await expect(page.getByRole("link", { name: ar.Workflow.overview.upload.action })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("overview-ar.png"), fullPage: true });
    await page.goto("/products");
    await upload("first");
    await expect(row("first").getByText(ar.Products.statuses.newCategory)).toBeVisible();
    const pending = await listProducts(db, brandId);
    expect(pending[0].categoryId).toBeNull();
    expect((await client.query("select id from categories where slug = 'earrings'")).rowCount).toBe(0);

    await row("first").locator("summary").click();
    await expect(row("first").getByRole("button", { name: ar.Products.createAndAssign })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("category-approval-ar.png"), fullPage: true });
    await row("first").getByRole("button", { name: ar.Products.createAndAssign }).click();
    await expect(page.getByText(ar.Products.categoryCreated, { exact: true })).toBeVisible();
    createdEarrings = true;

    await page.goto("/categories?category=earrings");
    await expect(page.getByRole("heading", { name: /Earrings/ })).toBeVisible();
    await expect(page.locator('input[name="shotType"]').first()).toHaveValue(/./);
    await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("heading", { name: /Earrings/ })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("category-rules-en.png"), fullPage: true });
    await page.getByRole("link", { name: en.CategoryRules.createCategory }).click();
    await page.getByLabel(en.CategoryRules.nameAr).fill("مشبك أذن");
    await page.getByLabel(en.CategoryRules.nameEn).fill("Ear Cuff");
    await page.getByLabel(en.CategoryRules.firstShot).fill("Profile close-up");
    await page.getByRole("button", { name: en.CategoryRules.createCategory }).click();
    await expect(page.getByRole("heading", { name: /Ear Cuff/ })).toBeVisible();
    createdCuff = true;
    await expect(page.locator('input[name="shotType"]')).toHaveValue("Profile close-up");

    await page.goto("/products");
    await upload("second");
    await expect(row("second").getByText(en.Products.statuses.suggested, { exact: true })).toBeVisible();
    await expect(row("second").locator("summary")).toHaveCount(0);
    await row("second").getByRole("link").click();
    await expect(page.getByLabel(en.Workflow.product.categoryField)).toHaveValue("earrings");
    await page.getByRole("button", { name: en.Products.confirm, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: en.Products.categorySaved })).toBeVisible();
    await page.getByRole("link", { name: en.Workflow.batch.action }).click();
    await expect(page.getByRole("checkbox", { name: new RegExp(sku("second")) })).toBeChecked();
    await expect(page.getByText(en.Workflow.batch.references.title, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: en.Batches.start, exact: true })).toBeDisabled();
    const rows = await listProducts(db, brandId);
    expect(rows[0].categoryId).toBeTruthy();
    expect(rows[1].categoryId).toBe(rows[0].categoryId);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: en.StudioOverview.recentBatches })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("overview-en.png"), fullPage: true });
    expect(errors).toEqual([]);
  } finally {
    await boss.stop({ graceful: false });
    try {
      const rows = await listProducts(db, brandId);
      await Promise.all(rows.flatMap(({ image }) => [storage.delete(image.key), storage.delete(image.thumbnail.key)]));
      await client.query("delete from products where brand_id = $1", [brandId]);
      await client.query("delete from brands where id = $1", [brandId]);
      const slugs = [...(createdEarrings ? ["earrings"] : []), ...(createdCuff ? ["ear-cuff"] : [])];
      if (slugs.length) {
        await client.query("delete from category_shot_rules where category_id in (select id from categories where slug = any($1))", [slugs]);
        await client.query("delete from categories where slug = any($1)", [slugs]);
      }
    } finally {
      storage.close();
      await Promise.all([close(), client.end()]);
    }
  }
});
