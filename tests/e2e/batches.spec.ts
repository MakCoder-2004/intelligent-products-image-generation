import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import {
  batchFixture,
  removeBatchFixture,
} from "../../apps/worker/src/handlers/batches.test-fixtures.ts";
import { createJobHandler, registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { getBatchDetails, startPlannedBatch } from "../../packages/db/src/batch-queries.ts";
import { createDatabaseClient } from "../../packages/db/src/index.ts";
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
  let pendingQcJobId: string | undefined;
  let refusedJobId: string | undefined;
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
    await expect(start).toBeDisabled();
    await expect(page.getByText(ar.Workflow.batch.select.title, { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: /RING-01/ }).check();
    await expect(page.getByText(ar.Workflow.batch.name.title, { exact: true })).toBeVisible();
    await expect(start).toBeDisabled();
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
    await expect(page.getByRole("link", { name: en.Review.batchAction })).toHaveAttribute("href", /^\/review\?batch=/);
    const switches = page.getByRole("region", { name: en.Batches.progress.eventLog });
    await expect(switches.getByText(/Switched from OpenAI.*to Codex CLI/)).toBeVisible();
    await expect(switches.getByText(/QuotaExceeded · Credits/)).toBeVisible();
    const variants = page.getByRole("region", { name: en.Batches.variants });
    const creditsBadges = variants.getByRole("button", { name: en.ProviderBadge.providers.openai });
    const codexBadges = variants.getByRole("button", { name: en.ProviderBadge.providers.codex });
    await expect(creditsBadges).toHaveCount(3);
    await expect(codexBadges).toHaveCount(3);
    const generatedThumbnails = variants.getByRole("img", { name: /Generated image for/ });
    await expect(generatedThumbnails).toHaveCount(6);

    const batchId = new URL(page.url()).pathname.split("/").at(-1)!;
    const saved = (await getBatchDetails(db, fixture.brandId, batchId))!;
    const selected = saved.variants.map((variant) => ({
      variant,
      output: variant.history.find(({ attempt }) => attempt.id === variant.selectedAttemptId)!,
    }));
    const { variant: codexVariant, output: codexOutput } = selected.find(
      ({ output }) => output.attempt.provider === "codex",
    )!;
    const codex = variants.locator("article").filter({
      has: page.getByRole("img", {
        name: `Generated image for ${codexVariant.sku}, variant ${codexVariant.position}`,
        exact: true,
      }),
    });
    const currency = new Intl.NumberFormat("en", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 6,
    });
    await codex.getByRole("button", { name: en.ProviderBadge.providers.codex }).focus();
    const tooltip = codex.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(`${en.ProviderBadge.model} ${codexOutput.attempt.model}`);
    await expect(tooltip).toContainText(
      `${en.ProviderBadge.cost} ${currency.format(Number(codexOutput.attempt.estimatedCostUsd))}`,
    );
    await expect(tooltip).toContainText(
      `${en.ProviderBadge.attempts} ${codexVariant.history.length}`,
    );
    await expect(tooltip).toContainText(`${en.ProviderBadge.qc} ${en.ProviderBadge.passed}`);
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();

    await codex.locator("summary").click();
    await expect(codex.getByRole("heading", { name: en.Batches.prompt })).toBeVisible();
    await expect(codex.locator("pre")).toContainText(
      codexVariant.position % 2 === 1 ? "Recolor the existing Paper" : "Keep all existing scene colors unchanged",
    );
    for (const { position, promptSnapshot } of saved.variants) {
      expect(promptSnapshot.includes("Recolor the existing Paper")).toBe(position % 2 === 1);
    }
    await expect(codex.getByRole("heading", { name: /Quality check · Passed/ })).toBeVisible();
    const filters = variants.getByRole("navigation", { name: en.Batches.progress.providerFilter });
    await filters.getByRole("link", { name: en.ProviderBadge.providers.codex }).click();
    await expect(page).toHaveURL(/\?provider=codex$/);
    await expect(creditsBadges).toHaveCount(0);
    await expect(codexBadges).toHaveCount(3);
    await expect(generatedThumbnails).toHaveCount(3);
    await filters.getByRole("link", { name: en.ProviderBadge.providers.openai }).click();
    await expect(page).toHaveURL(/\?provider=openai$/);
    await expect(codexBadges).toHaveCount(0);
    await expect(creditsBadges).toHaveCount(3);
    await filters.getByRole("link", { name: en.Batches.progress.allProviders }).click();
    await expect(generatedThumbnails).toHaveCount(6);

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
    for (const {
      output: { attempt },
    } of selected) {
      expect(images.find(({ attemptId }) => attemptId === attempt.id)).toMatchObject({
        provider: attempt.provider,
        model: attempt.model,
        estimatedCostUsd: attempt.estimatedCostUsd,
      });
    }
    const budgets = page.getByRole("region", { name: en.Batches.progress.spend });
    for (const provider of ["openai", "codex"] as const) {
      const recorded = ledger.filter(
        (entry) => entry.provider === provider && entry.status === "recorded",
      );
      const total = recorded.reduce(
        (sum, entry) => sum + Number(entry.actualCostUsd ?? entry.estimatedCostUsd),
        0,
      );
      await expect(budgets.locator(`[data-batch-spend="${provider}"]`)).toHaveText(
        currency.format(total),
      );
    }
    await page.screenshot({ path: testInfo.outputPath("batch-progress-en.png"), fullPage: true });
    await page.getByRole("button", { name: en.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("region", { name: ar.Batches.progress.spend })).toBeVisible();
    await expect(page.getByRole("button", { name: ar.ProviderBadge.providers.openai })).toHaveCount(
      3,
    );
    await page.screenshot({ path: testInfo.outputPath("batch-progress-ar.png"), fullPage: true });

    await boss.offWork("qc-variant");
    const canceledId = randomUUID();
    await startPlannedBatch(db, boss, fixture.brandId, canceledId, {
      name: "Cancel pending QC",
      productIds: [[...fixture.productInputs.keys()][0]],
      variantsPerProduct: 1,
      primaryProvider: "codex",
      fallbackProvider: null,
      visionProvider: "openai",
    });
    const details = () => getBatchDetails(db, fixture!.brandId, canceledId);
    await expect.poll(details, { timeout: 15_000 }).toMatchObject({
      variants: [{ status: "running", selectedAttemptId: expect.any(String) }],
    });
    const qcJob = await boss.getJobById("qc-variant", (await details())!.variants[0].selectedAttemptId!);
    if (!qcJob) throw new Error("Expected a pending QC job");
    pendingQcJobId = qcJob.id;
    await page.goto(`/batches/${canceledId}`);
    await page.getByRole("button", { name: ar.Batches.progress.cancel, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: ar.Batches.statuses.canceled })).toBeVisible();
    const log = page.getByRole("region", { name: ar.Batches.progress.eventLog });
    const live = log.getByText(ar.Batches.progress.live, { exact: true });
    await expect(live).toBeVisible();
    const handle = createJobHandler(db, { ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" }, boss);
    await handle("qc-variant", qcJob);
    await expect(live).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: ar.Batches.variants })
        .getByText(ar.Batches.progress.states.ready, { exact: true }),
    ).toBeVisible();

    await boss.offWork("generate-variant");
    const refusedId = randomUUID();
    await startPlannedBatch(db, boss, fixture.brandId, refusedId, {
      name: "Provider unavailable",
      productIds: [[...fixture.productInputs.keys()][0]],
      variantsPerProduct: 1,
      primaryProvider: "openai",
      fallbackProvider: null,
      visionProvider: "openai",
    });
    const client = createDatabaseClient(databaseUrl);
    await client.connect();
    try {
      await client.query("update batches set router_state = $1 where id = $2", [
        { batchProvider: "openai", disabledProviders: ["openai"] },
        refusedId,
      ]);
    } finally {
      await client.end();
    }
    const refusedRun = (await getBatchDetails(db, fixture.brandId, refusedId))!;
    refusedJobId = refusedRun.variants[0].generationJobId!;
    const refusedJob = await boss.getJobById("generate-variant", refusedJobId);
    if (!refusedJob) throw new Error("Expected a generation job");
    await handle("generate-variant", refusedJob);
    await page.goto(`/batches/${refusedId}`);
    await expect(log.getByText(ar.Batches.progress.refusalReasons.provider_unavailable)).toBeVisible();
    await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.getByRole("region", { name: en.Batches.progress.eventLog })
      .getByText(en.Batches.progress.refusalReasons.provider_unavailable)).toBeVisible();
    expect(browserErrors).toEqual([]);
  } finally {
    try {
      if (pendingQcJobId) await boss.deleteJob("qc-variant", pendingQcJobId);
      if (refusedJobId) await boss.deleteJob("generate-variant", refusedJobId);
      await boss.stop({ graceful: false });
      if (fixture) await removeBatchFixture(db, fixture);
      if (alternate) await removeBatchFixture(db, alternate);
    } finally {
      await close();
    }
  }
});
