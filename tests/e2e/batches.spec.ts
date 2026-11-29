import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import {
  batchFixture,
  removeBatchFixture,
} from "../../apps/worker/src/handlers/batches.test-fixtures.ts";
import { registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { getBatchDetails } from "../../packages/db/src/batch-queries.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";

test("switches batch brands in Arabic and English, then runs a batch with fallback", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  test.setTimeout(90_000);
  if (existsSync(".env")) process.loadEnvFile();
  if (!baseURL) throw new Error("The Batches golden path requires a base URL");
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const boss = createBoss(databaseUrl, { consumer: false });
  const { db, close } = openJobDatabase(databaseUrl);
  let fixture: Awaited<ReturnType<typeof batchFixture>> | undefined;
  let alternate: Awaited<ReturnType<typeof batchFixture>> | undefined;
  const name = "Catalog fallback";
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  try {
    fixture = await batchFixture(db, "Batch golden path", "#395560");
    alternate = await batchFixture(db, "Alternate batch brand", "#835c33", 1);
    await boss.start();
    await createJobQueues(boss);
    await registerJobWorkers(boss, db, {
      ...process.env,
      PROVIDER_MODE: "fake",
      FAKE_PROVIDER_SCENARIO: "quota_after:3",
    });
    await context.addCookies([
      { name: "BRAND_ID", value: fixture.brandId, url: baseURL },
      { name: "NEXT_LOCALE", value: "ar", url: baseURL },
    ]);

    await page.goto("/batches/new");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const arBrand = page.getByRole("combobox", { name: ar.Batches.brand, exact: true });
    await expect(arBrand).toHaveValue(fixture.brandId);
    await page.getByRole("checkbox", { name: /RING-01/ }).check();
    await expect(page.getByText(/Macro on surface/)).toHaveCount(3);
    await arBrand.selectOption(alternate.brandId);
    await expect(arBrand).toHaveValue(alternate.brandId);
    await expect(page.getByRole("checkbox", { name: /RING-01/ })).not.toBeChecked();
    await expect(page.getByText(/Macro on surface/)).toHaveCount(0);
    await page.getByRole("checkbox", { name: /RING-01/ }).check();
    await expect(page.getByText(/Macro on surface/)).toHaveCount(1);
    const thumbnails = page.locator("details img");
    const loadedThumbnails = () =>
      thumbnails.evaluateAll(
        (images) => images.filter((image) => (image as HTMLImageElement).naturalWidth > 0).length,
      );
    await expect.poll(loadedThumbnails).toBe(1);
    await page.screenshot({ path: testInfo.outputPath("batch-setup-ar.png"), fullPage: true });

    await context.addCookies([{ name: "NEXT_LOCALE", value: "en", url: baseURL }]);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    const enBrand = page.getByRole("combobox", { name: en.Batches.brand, exact: true });
    await expect(enBrand).toHaveValue(alternate.brandId);
    await enBrand.selectOption(fixture.brandId);
    await expect(enBrand).toHaveValue(fixture.brandId);
    await page.getByRole("checkbox", { name: /RING-01/ }).check();
    await expect(page.getByText(/Macro on surface/)).toHaveCount(3);
    await expect.poll(loadedThumbnails).toBe(3);
    await page.screenshot({ path: testInfo.outputPath("batch-setup-en.png"), fullPage: true });

    await context.addCookies([{ name: "NEXT_LOCALE", value: "ar", url: baseURL }]);
    await page.reload();
    const start = page.getByRole("button", { name: ar.Batches.start, exact: true });
    await start.click();
    await expect(page.getByText(ar.Batches.errors.name)).toBeVisible();
    await expect(page.getByText(ar.Batches.errors.productIds)).toBeVisible();
    await page.getByLabel(ar.Batches.name, { exact: true }).fill(name);
    const search = page.getByLabel(ar.Batches.search, { exact: true });
    await search.fill("RING");
    await page.getByRole("checkbox", { name: /RING-01/ }).check();
    await expect(page.getByRole("checkbox", { name: /BROOCH-02/ })).toHaveCount(0);
    await search.clear();
    await page.getByRole("checkbox", { name: /BROOCH-02/ }).check();
    const estimate = page.getByRole("complementary", { name: ar.Batches.estimate });
    await expect(estimate.getByText(ar.Batches.totalCost)).toBeVisible();
    await expect(estimate.getByText(ar.Batches.remainingCredits)).toBeVisible();
    await expect(estimate.getByText(/^[6٦]$/)).toBeVisible();
    await expect(page.getByText(ar.Batches.limitedMatches)).toHaveCount(2);
    await expect(page.getByText(/Macro on surface/)).toHaveCount(3);
    await expect(page.getByText(/Close-up on fabric/)).toHaveCount(3);
    await start.click();
    await expect(page).toHaveURL(/\/batches\/[a-f0-9-]+$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText(en.Batches.statuses.completed, { exact: true })).toBeVisible({
      timeout: 45_000,
    });
    const switches = page.getByRole("region", { name: en.Batches.providerEvents });
    await expect(switches.getByText(/Switched from OpenAI.*to Codex CLI/)).toBeVisible();
    const variants = page.getByRole("region", { name: en.Batches.variants });
    await expect(variants.locator("summary [data-provider='openai']")).toHaveText(
      Array(3).fill(en.Batches.providerBadges.openai),
    );
    await expect(variants.locator("summary [data-provider='codex']")).toHaveText(
      Array(3).fill(en.Batches.providerBadges.codex),
    );
    const codex = variants
      .locator("details")
      .filter({ has: page.locator("summary [data-provider='codex']") })
      .first();
    await codex.locator("summary").click();
    await expect(codex.getByRole("heading", { name: en.Batches.prompt })).toBeVisible();
    await expect(codex.locator("pre")).toContainText("Recolor the existing Paper");
    await expect(codex.getByRole("heading", { name: /Quality check · Passed/ })).toBeVisible();

    const batchId = new URL(page.url()).pathname.split("/").at(-1)!;
    const saved = (await getBatchDetails(db, fixture.brandId, batchId))!;
    const ledger = await db.query.spendLedger.findMany({
      where: (table, { eq }) => eq(table.batchId, batchId),
    });
    const images = ledger.filter(
      ({ operation, status }) => operation === "generate-variant" && status === "recorded",
    );
    expect(images).toHaveLength(6);
    expect(
      ledger.filter(({ operation, status }) => operation === "qc-variant" && status === "recorded"),
    ).toHaveLength(6);
    expect(images.reduce((total, entry) => total + Number(entry.estimatedCostUsd), 0)).toBeCloseTo(
      saved.variants.reduce(
        (total, variant) =>
          total +
          Number(
            variant.history.find(({ attempt }) => attempt.id === variant.selectedAttemptId)?.attempt
              .estimatedCostUsd,
          ),
        0,
      ),
    );
    expect(browserErrors).toEqual([]);
  } finally {
    try {
      await boss.stop({ graceful: false });
      if (fixture) await removeBatchFixture(db, fixture);
      if (alternate) await removeBatchFixture(db, alternate);
    } finally {
      await close();
    }
  }
});
