import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import { batchFixture, removeBatchFixture } from "../../apps/worker/src/handlers/batches.test-fixtures.ts";
import { readStoredZip } from "../../apps/worker/src/export/read-zip.test-fixture.ts";
import { registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { getBatchDetails, startPlannedBatch } from "../../packages/db/src/batch-queries.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";
import { getReviewQueue, saveReviewDecision } from "../../packages/db/src/review-queries.ts";

for (const [locale, messages, direction, forward, backward] of [
  ["ar", ar, "rtl", "ArrowLeft", "ArrowRight"],
  ["en", en, "ltr", "ArrowRight", "ArrowLeft"],
] as const) {
  test(`reviews and exports outputs in ${locale}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    if (existsSync(".env")) process.loadEnvFile();
    if (!baseURL) throw new Error("The Review golden path requires a base URL");
    const url = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
    const boss = createBoss(url, { consumer: false });
    const { db, close } = openJobDatabase(url);
    let fixture: Awaited<ReturnType<typeof batchFixture>> | undefined;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const { Review: t } = messages;
    try {
      fixture = await batchFixture(db, `Review golden path ${locale}`, "#395560");
      const { brandId, productInputs } = fixture;
      const batchId = randomUUID();
      const batchName = `Keyboard review ${locale}`;
      await boss.start();
      await createJobQueues(boss);
      await registerJobWorkers(boss, db, {
        ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok",
      });
      await startPlannedBatch(db, boss, brandId, batchId, {
        name: batchName, productIds: [...productInputs.keys()], variantsPerProduct: 3,
        primaryProvider: "openai", fallbackProvider: "codex", visionProvider: "openai",
      });
      await expect.poll(async () => (await getBatchDetails(db, brandId, batchId))?.batch.status, {
        timeout: 45_000,
      }).toBe("completed");
      const readQueue = () => getReviewQueue(db, brandId, { batch: batchId, decision: "pending" });
      const [first, second, third, fourth] = (await readQueue()).items;
      await context.addCookies([
        { name: "BRAND_ID", value: brandId, url: baseURL },
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
      ]);

      await page.setViewportSize({ width: 1440, height: 960 });
      await page.goto(`/review?batch=${batchId}`);
      await expect(page.locator("html")).toHaveAttribute("dir", direction);
      await expect(page.getByRole("heading", { name: batchName, exact: true })).toBeVisible();
      const queue = page.getByRole("group", { name: t.queue });
      await expect(queue.getByRole("button")).toHaveCount(6);
      const card = (id: string) => queue.locator(`#review-${id}`);
      const badge = (id: string) => card(id).locator("..").locator("[data-provider]");
      const qc = page.getByRole("combobox", { name: t.quality, exact: true });
      await qc.selectOption("flagged");
      await expect(queue.getByRole("button")).toHaveCount(0);
      await qc.selectOption("");
      await expect(queue.getByRole("button")).toHaveCount(6);
      await card(first.id).focus();
      await page.keyboard.press(forward);
      await expect(card(second.id)).toBeFocused();
      await page.keyboard.press(backward);
      await expect(card(first.id)).toBeFocused();
      const columns = await queue.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
      await page.keyboard.press("ArrowDown");
      await expect(queue.getByRole("button").nth(columns)).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(card(first.id)).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath(`review-${locale}.png`) });

      await badge(second.id).click();
      await expect(card(second.id)).toHaveAttribute("aria-pressed", "true");
      await card(first.id).focus();
      await page.keyboard.press("Tab");
      await expect(badge(first.id)).toBeFocused();
      await page.keyboard.press("a");
      await expect(card(first.id)).toHaveCount(0);
      await expect(card(second.id)).toBeFocused();
      await page.keyboard.press("r");
      const reject = page.getByRole("dialog", { name: t.rejectTitle });
      await expect(reject).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(reject).toBeHidden();
      await expect(card(second.id)).toBeFocused();
      await page.keyboard.press("r");
      await page.keyboard.press("2");
      await expect(reject.getByRole("radio", { name: new RegExp(t.choices.wrong_scale) })).toBeChecked();
      await page.screenshot({ path: testInfo.outputPath(`review-reject-${locale}.png`) });
      await page.keyboard.press("Enter");
      await expect(card(second.id)).toHaveCount(0);
      await expect(card(third.id)).toBeFocused();
      await page.keyboard.press("g");
      const regenerate = page.getByRole("dialog", { name: t.regenerateTitle });
      await expect(regenerate).toBeVisible();
      const stableThumbnail = card(fourth.id).locator("img").first();
      const thumbnailUrl = (await stableThumbnail.getAttribute("src"))!;
      await page.keyboard.press("1");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await readQueue()).items.find(({ id }) => id === third.id)?.history.length, {
        timeout: 20_000,
      }).toBe(2);
      await expect(card(third.id)).toBeVisible();
      await expect(stableThumbnail).toHaveAttribute("src", thumbnailUrl);
      await page.reload();
      await expect(queue.getByRole("button")).toHaveCount(4);
      await expect(card(third.id)).toHaveAttribute("aria-label", new RegExp(t.states.pending));

      const decisions = page.getByRole("navigation", { name: t.decisionFilter });
      await decisions.getByRole("link", { name: new RegExp(`^${t.states.approved}`) }).press("Enter");
      await expect(card(first.id)).toBeVisible();
      await expect(queue.getByRole("button")).toHaveCount(1);
      await decisions.getByRole("link", { name: new RegExp(`^${t.states.rejected}`) }).press("Enter");
      await expect(card(second.id)).toBeVisible();
      const history = page.getByRole("complementary", { name: t.inspector }).locator("details");
      await history.locator("summary").press("Enter");
      await expect(history.getByText(new RegExp(t.choices.wrong_scale))).toBeVisible();
      await decisions.getByRole("link", { name: new RegExp(`^${t.states.pending}`) }).press("Enter");
      await expect(card(third.id)).toBeVisible();
      await history.locator("summary").press("Enter");
      await expect(history.locator("ol > li")).toHaveCount(2);
      await expect(history.getByText(new RegExp(t.choices.same_reference))).toBeVisible();

      await card(fourth.id).focus();
      await page.keyboard.press("a");
      await expect(card(fourth.id)).toHaveCount(0);
      await decisions.getByRole("link", { name: new RegExp(`^${t.states.approved}`) }).press("Enter");
      await expect(queue.getByRole("button")).toHaveCount(2);

      const exportText = messages.Export;
      const exportDialog = page.getByRole("dialog", { name: exportText.title });
      const download = async (button: string, wanted: typeof items, label: string) => {
        await page.getByRole("button", { name: button, exact: true }).click();
        await expect(exportDialog).toBeVisible();
        const build = exportDialog.getByRole("button", { name: exportText.build });
        await expect(build).toBeEnabled();
        await page.screenshot({ path: testInfo.outputPath(`export-${label}-${locale}.png`) });
        await build.click();
        const link = exportDialog.getByRole("link", { name: exportText.download });
        await expect(link).toBeVisible({ timeout: 30_000 });
        await page.reload();
        await expect(link).toBeVisible();
        const id = new URL(page.url()).searchParams.get("export");
        expect(id).toBeTruthy();
        const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
        expect(file.suggestedFilename()).toMatch(/^approved-images-.*\.zip$/);
        const entries = readStoredZip(await readFile(await file.path()));
        const names = wanted.map((item) => `${item.sku}_${item.position}_4x5.jpg`);
        expect([...entries.keys()].sort()).toEqual([...names, "metadata.csv"].sort());
        const csv = entries.get("metadata.csv")!;
        expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
        const [header, ...lines] = csv.toString("utf8").trimEnd().split("\r\n");
        expect(header).toBe("\uFEFFfilename,SKU,category_ar,category_en,batch,reference,provider,model,estimated_cost_usd,attempts,qc_status,qc_reasons,approved_at,content,format");
        expect(lines).toHaveLength(wanted.length);
        for (const [index, item] of wanted.entries()) {
          const name = names[index];
          const row = lines.find((line) => line.startsWith(`${name},`));
          const provenance = item.provenance;
          const filenamePrefix = `${name},${item.sku},${item.category},`;
          expect(row).toEqual(expect.stringContaining(filenamePrefix));
          expect(row).toContain(`,${batchName},${item.referenceName},Credits,${provenance.model},`);
          expect(row).toContain(`,${provenance.attempts},passed,`);
          expect(row).toMatch(/,\d{4}-\d{2}-\d{2}T[\d:.]+Z,original,\d+x\d+$/);
          expect(entries.get(name)?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
        }
        await exportDialog.getByRole("button", { name: exportText.close, exact: true }).last().click();
        return id;
      };
      const items = [first, fourth];
      const batchExport = await download(exportText.batch, items, "batch");
      const checkbox = card(first.id).locator("..").getByRole("checkbox");
      await card(first.id).focus();
      await page.keyboard.press("x");
      await expect(checkbox).toBeChecked();
      await checkbox.uncheck();
      await expect(checkbox).not.toBeChecked();
      await checkbox.check();
      const selectionExport = await download(exportText.selected, [first], "selection");
      await page.reload();
      await decisions.getByRole("link", { name: new RegExp(`^${t.states.rejected}`) }).click();
      await page.getByRole("button", { name: exportText.viewStatus }).click();
      await expect(page).toHaveURL(new RegExp(`export=${selectionExport}$`));
      await expect(exportDialog.getByRole("link", { name: exportText.download })).toBeVisible();
      await exportDialog.getByRole("button", { name: exportText.close, exact: true }).last().click();

      await page.getByRole("link", { name: exportText.history }).click();
      await page.locator(`a[href="/export?export=${batchExport}"]`).click();
      const oldDownload = exportDialog.getByRole("link", { name: exportText.download });
      await expect(oldDownload).toBeVisible();
      expect(await saveReviewDecision(db, async () => boss, brandId, {
        variantId: fourth.id, attemptId: fourth.attemptId, requestId: randomUUID(), action: "reject", reason: "artifacts",
      })).toBe("saved");
      await oldDownload.click();
      await expect(exportDialog.getByRole("alert")).toHaveText(exportText.errors.stale);
      await expect(oldDownload).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`export-stale-${locale}.png`) });
      await exportDialog.getByRole("button", { name: exportText.rebuild }).click();
      await expect(oldDownload).toBeVisible({ timeout: 30_000 });
      const [rebuilt] = await Promise.all([page.waitForEvent("download"), oldDownload.click()]);
      const currentEntries = readStoredZip(await readFile(await rebuilt.path()));
      expect([...currentEntries.keys()]).toEqual([`${first.sku}_${first.position}_4x5.jpg`, "metadata.csv"]);
      expect(errors).toEqual([]);
    } finally {
      try {
        await boss.stop({ graceful: false });
        if (fixture) {
          const brandId = fixture.brandId;
          const rows = await db.query.exports.findMany({
            where: (table, { eq }) => eq(table.brandId, brandId),
            columns: { fileKey: true, stagingKey: true },
          });
          for (const { fileKey, stagingKey } of rows) {
            if (fileKey) fixture.files.push(fileKey);
            if (stagingKey) fixture.files.push(stagingKey);
          }
          await removeBatchFixture(db, fixture);
        }
      } finally {
        await close();
      }
    }
  });
}
