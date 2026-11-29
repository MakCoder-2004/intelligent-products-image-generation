import { expect, test as base, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import messages from "../../apps/web/messages/ar.json" with { type: "json" };
import english from "../../apps/web/messages/en.json" with { type: "json" };
import { readBundledFont } from "../../packages/canvas/src/font-node.ts";
import { customFontAlias } from "../../packages/canvas/src/fonts.ts";
import { sampleFontFile, sampleSourcePng } from "../../packages/canvas/src/samples";
import { envSchema } from "../../packages/core/src/index.ts";
import { createDatabase, createDatabaseClient, getBrand } from "../../packages/db/src/index.ts";
import { createStorage } from "../../packages/db/src/storage.ts";

const ar = messages.Canvas;
const en = english.Canvas;

const test = base.extend<{ arabicBrand: string }>({
  arabicBrand: async ({ context, baseURL }, use) => {
    if (existsSync(".env")) process.loadEnvFile();
    if (!baseURL) throw new Error("The Canvas golden path requires a base URL");
    const id = randomUUID();
    const client = createDatabaseClient(
      envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL),
    );
    const storage = createStorage(id);
    try {
      await client.connect();
      await client.query("insert into brands (id, name) values ($1, $2)", [
        id,
        "Canvas golden path",
      ]);
      await context.addCookies([
        { name: "BRAND_ID", value: id, url: baseURL },
        { name: "NEXT_LOCALE", value: "ar", url: baseURL },
      ]);
      await use(id);
    } finally {
      try {
        const brand = await getBrand(createDatabase(client), id);
        for (const { key } of brand?.fonts ?? []) await storage.delete(key);
        await client.query("delete from brands where id = $1", [id]);
      } finally {
        storage.close();
        await client.end();
      }
    }
  },
});

async function uploadSample(page: Page) {
  await page.goto("/dev/storage");
  await page.locator('input[type="file"]').setInputFiles({
    name: "synthetic-ring.png",
    mimeType: "image/png",
    buffer: Buffer.from(sampleSourcePng, "base64"),
  });
  await page.getByRole("button", { name: ar.dev.upload, exact: true }).click();
  await expect(page).toHaveURL(/\/dev\/storage\?id=/);
}

async function autosave(page: Page, edit: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/document") &&
        response.request().postDataJSON()?.action === "save",
    ),
    edit(),
  ]);
  expect(response.ok()).toBe(true);
}

test("opens a stored image, saves an Arabic edit, and restores canvas versions", async ({
  page,
  arabicBrand,
}) => {
  // Font upload, two format exports, and version history can take over 30 seconds.
  test.setTimeout(120_000);
  await uploadSample(page);
  const id = new URL(page.url()).searchParams.get("id");
  expect(id).toBeTruthy();

  await page.goto(`/dev/canvas?id=${id}`);
  await page.getByRole("link", { name: ar.dev.openEditor, exact: true }).click();
  await expect(page).toHaveURL(/\/canvas\/[0-9a-f-]+\?from=dev/);
  const editorUrl = page.url();
  const inspector = page.getByRole("complementary", { name: ar.inspector });
  const status = page.locator("main > header").getByRole("status");

  const rail = page.getByRole("navigation", { name: ar.toolRail });
  const exposure = page.getByRole("slider", { name: new RegExp(ar.adjustments.exposure) });
  await expect(exposure).toBeEnabled();
  await autosave(page, () => exposure.press("ArrowRight"));
  await expect(exposure).toHaveValue("1");
  const textTool = rail.getByRole("button", { name: ar.tools.text, exact: true });
  await expect(textTool).toBeEnabled();
  await textTool.click();
  await expect(textTool).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: ar.content.uploadFont })).toBeVisible();
  const fontInput = page.getByLabel(ar.content.uploadFont, { exact: true });
  await expect(fontInput).toBeHidden();
  const fontBytes = await readBundledFont(sampleFontFile);
  if (!fontBytes) throw new Error("Missing bundled Arabic test font");
  const upload = page.waitForResponse(
    (response) => response.url().endsWith("/font") && response.request().method() === "POST",
  );
  await fontInput.setInputFiles({
    name: "Arabic brand.woff2",
    mimeType: "font/woff2",
    buffer: fontBytes,
  });
  expect((await upload).status()).toBe(204);
  await page.getByRole("button", { name: ar.addText, exact: true }).click();
  const firstEdit = "مجموعة الخواتم";
  const secondEdit = "تفاصيل الموسم";
  const text = inspector.getByRole("textbox", { name: ar.textContent });
  await autosave(page, () => text.fill(firstEdit));
  await expect(status).toContainText(ar.saveState.saved);
  const font = inspector.getByRole("combobox", { name: ar.content.font, exact: true });
  const weight = inspector.getByRole("combobox", { name: ar.content.weight, exact: true });
  const spacing = inspector.getByRole("spinbutton", { name: ar.content.letterSpacing });
  const arc = inspector.getByRole("spinbutton", { name: ar.content.curveAngle });
  await inspector.getByText(ar.content.textStyle, { exact: true }).click();
  const brandFont = font.locator(`option[value^="${arabicBrand}/brand-assets/"]`);
  await expect(brandFont).toHaveCount(1);
  const fontKey = await brandFont.getAttribute("value");
  if (!fontKey) throw new Error("The uploaded brand font has no asset key");
  await autosave(page, async () => {
    await font.selectOption(fontKey);
  });
  await autosave(page, async () => {
    await weight.selectOption("bold");
  });
  await autosave(page, async () => {
    await spacing.fill("4");
    await spacing.press("Enter");
  });
  await autosave(page, async () => {
    await arc.fill("85");
    await arc.press("Enter");
  });
  await expect(status).toContainText(ar.saveState.saved);

  await page.goto(`/dev/canvas?id=${id}`);
  await page.getByRole("link", { name: ar.dev.openEditor, exact: true }).click();
  await expect(page).toHaveURL(editorUrl);
  const originalLayer = inspector.getByRole("button", { name: new RegExp(firstEdit) });
  await expect(originalLayer).toBeVisible();
  await originalLayer.click();
  await expect(inspector.getByRole("textbox", { name: ar.textContent })).toHaveValue(firstEdit);
  await expect(font).toHaveValue(fontKey);
  await expect(weight).toHaveValue("bold");
  await inspector.getByText(ar.content.textStyle, { exact: true }).click();
  await expect(spacing).toHaveValue("4");
  await expect(arc).toHaveValue("85");
  await expect
    .poll(() =>
      page.evaluate(
        (alias) =>
          [...document.fonts].some((face) => face.family === alias && face.status === "loaded"),
        customFontAlias(fontKey),
      ),
    )
    .toBe(true);

  const size = page.locator("main > header").getByRole("combobox", { name: ar.canvasSize });
  await size.selectOption("1080x1920");
  await autosave(page, () => page.getByRole("button", { name: ar.imageTools.saveFormat, exact: true }).click());
  await expect(size).toHaveValue("1080x1920");
  await expect(originalLayer).toBeVisible();
  await page.getByRole("button", { name: ar.export, exact: true }).click();
  for (const height of [1920, 1350]) {
    const request = page.waitForEvent("download");
    await page.getByRole("button", { name: new RegExp(`PNG.*1080.*${height}`) }).click();
    const download = await request;
    expect(download.suggestedFilename()).toBe(`canvas-1080x${height}.png`);
    const path = await download.path();
    expect(path).toBeTruthy();
    const png = await readFile(path!);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, height]);
  }
  await page.keyboard.press("Escape");
  await autosave(page, async () => {
    await size.selectOption("1080x1350");
  });
  await originalLayer.click();

  await page.getByRole("button", { name: ar.history, exact: true }).click();
  const history = page.getByRole("dialog", { name: ar.history });
  const checkpoint = "مسودة العرض";
  await history.getByLabel(ar.versionName).fill(checkpoint);
  await history.getByRole("button", { name: ar.saveVersion, exact: true }).click();
  const version = history.getByRole("listitem").filter({ hasText: checkpoint });
  await expect(version).toBeVisible();
  await history.getByRole("button", { name: ar.close, exact: true }).click();
  await autosave(page, () => text.fill(secondEdit));
  await expect(status).toContainText(ar.saveState.saved);

  await page.getByRole("button", { name: ar.history, exact: true }).click();
  await version.getByRole("button", { name: ar.restore, exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await history.getByRole("button", { name: ar.close, exact: true }).click();
  await expect(originalLayer).toBeVisible();
  await expect(inspector.getByRole("button", { name: new RegExp(secondEdit) })).toHaveCount(0);

  await page.getByRole("button", { name: ar.history, exact: true }).click();
  await history.getByRole("button", { name: ar.revert, exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(3, { timeout: 15_000 });
  await history.getByRole("button", { name: ar.close, exact: true }).click();
  await expect(originalLayer).toHaveCount(0);
  await expect(inspector.getByText(ar.originalImage)).toBeVisible();
  await page.reload();
  await expect(originalLayer).toHaveCount(0);
  await expect(inspector.getByText(ar.originalImage)).toBeVisible();
});

test("keeps a saved adjustment and accepts the next edit after reload", async ({ page }) => {
  await uploadSample(page);
  await page.getByRole("link", { name: ar.dev.openEditor, exact: true }).click();
  await expect(page).toHaveURL(/\/canvas\/[0-9a-f-]+\?from=dev/);
  await page.getByRole("button", { name: messages.Shell.switchLanguage }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

  const exposure = page.getByRole("slider", { name: new RegExp(en.adjustments.exposure) });
  const status = page.locator("main > header").getByRole("status");
  const conflict = page.getByRole("alert").filter({ hasText: en.conflictMessage });
  const saveExposure = async (value: string) => {
    await expect(exposure).toBeEnabled();
    await autosave(page, () => exposure.press("ArrowLeft"));
    await expect(exposure).toHaveValue(value);
    await expect(status).toContainText(en.saveState.saved);
  };

  await expect(exposure).toHaveValue("0");
  await saveExposure("-1");
  await page.reload();
  await expect(exposure).toBeEnabled();
  await expect(exposure).toHaveValue("-1");
  await expect(conflict).toHaveCount(0);
  await saveExposure("-2");
  await expect(conflict).toHaveCount(0);
});
