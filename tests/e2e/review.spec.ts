import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import { batchFixture, removeBatchFixture } from "../../apps/worker/src/handlers/batches.test-fixtures.ts";
import { registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { getBatchDetails, startPlannedBatch } from "../../packages/db/src/batch-queries.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";
import { getReviewQueue } from "../../packages/db/src/review-queries.ts";

for (const [locale, messages, direction, forward, backward] of [
  ["ar", ar, "rtl", "ArrowLeft", "ArrowRight"],
  ["en", en, "ltr", "ArrowRight", "ArrowLeft"],
] as const) {
  test(`reviews outputs with the keyboard in ${locale}`, async ({ page, context, baseURL }, testInfo) => {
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
      expect(errors).toEqual([]);
    } finally {
      try {
        await boss.stop({ graceful: false });
        if (fixture) await removeBatchFixture(db, fixture);
      } finally {
        await close();
      }
    }
  });
}
