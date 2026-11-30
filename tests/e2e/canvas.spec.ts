import { expect, test as base, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import messages from "../../apps/web/messages/ar.json" with { type: "json" };
import english from "../../apps/web/messages/en.json" with { type: "json" };
import { readBundledFont } from "../../packages/canvas/src/font-node.ts";
import { customFontAlias } from "../../packages/canvas/src/fonts.ts";
import { sampleFontFile, sampleSourcePng } from "../../packages/canvas/src/samples";
import { pngDifference } from "../../packages/canvas/visual/pixels.ts";
import { createJobHandler } from "../../apps/worker/src/jobs.ts";
import { readStoredZip } from "../../apps/worker/src/export/read-zip.test-fixture.ts";
import { envSchema } from "../../packages/core/src/index.ts";
import { createDatabase, createDatabaseClient, getBrand } from "../../packages/db/src/index.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";
import { createStorage, objectKey } from "../../packages/db/src/storage.ts";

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
  await rail.getByRole("button", { name: ar.tools.adjust, exact: true }).click();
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
  test.setTimeout(120_000);
  await uploadSample(page);
  await page.getByRole("link", { name: ar.dev.openEditor, exact: true }).click();
  await expect(page).toHaveURL(/\/canvas\/[0-9a-f-]+\?from=dev/);
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "en", url: new URL(page.url()).origin }]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

  const exposure = page.getByRole("slider", { name: new RegExp(en.adjustments.exposure) });
  const status = page.locator("main > header").getByRole("status");
  const conflict = page.getByRole("alert").filter({ hasText: en.conflictMessage });
  const openAdjustments = () => page.getByRole("navigation", { name: en.toolRail })
    .getByRole("button", { name: en.tools.adjust, exact: true }).click();
  const saveExposure = async (value: string) => {
    await expect(exposure).toBeEnabled();
    await autosave(page, () => exposure.press("ArrowLeft"));
    await expect(exposure).toHaveValue(value);
    await expect(status).toContainText(en.saveState.saved);
  };

  await openAdjustments();
  await expect(exposure).toHaveValue("0");
  await saveExposure("-1");
  await page.reload();
  await openAdjustments();
  await expect(exposure).toBeEnabled();
  await expect(exposure).toHaveValue("-1");
  await expect(conflict).toHaveCount(0);
  await saveExposure("-2");
  await expect(conflict).toHaveCount(0);

  const rail = page.getByRole("navigation", { name: en.toolRail });
  const inspector = page.getByRole("complementary", { name: en.inspector });
  const title = inspector.getByRole("textbox", { name: en.textContent, exact: true });
  const chooseLayout = (name: string) => page.getByRole("button", { name: new RegExp(`^${name} `) }).click();
  await rail.getByRole("button", { name: en.tools.layouts, exact: true }).click();
  await chooseLayout(en.studio.layouts.signature.name);
  await expect(title).toHaveValue(/\S/);
  const starterTitle = await title.inputValue();
  await title.fill("Ring study");
  await inspector.getByText(en.studio.groupPosition, { exact: true }).click();
  const x = inspector.getByRole("spinbutton", { name: en.studio.x });
  await x.fill("60");
  await x.press("Enter");
  await expect(x).toHaveValue("60");
  await chooseLayout(en.studio.layouts.launch.name);
  const replacement = page.getByRole("dialog", { name: en.studio.replaceTitle });
  await replacement.getByRole("button", { name: en.studio.cancel }).click();
  await expect(title).toHaveValue("Ring study");
  await chooseLayout(en.studio.layouts.launch.name);
  await replacement.getByRole("button", { name: en.studio.replaceAction }).click();
  await expect(title).toHaveValue(starterTitle);
  await page.getByRole("button", { name: en.undo, exact: true }).click();
  await expect(inspector.getByRole("button", { name: "Ring study", exact: true })).toBeVisible();
  await rail.getByRole("button", { name: en.tools.elements, exact: true }).click();
  await page.getByRole("button", { name: en.studio.ornaments.rule, exact: true }).click();
  await expect(inspector.getByRole("button", { name: en.studio.ornaments.rule, exact: true })).toBeVisible();
  await page.getByRole("button", { name: en.studio.preview, exact: true }).click();
  await expect(inspector).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(inspector).toBeVisible();
  await expect(status).toContainText(en.saveState.saved);
  await page.reload();
  await expect(inspector.getByRole("button", { name: "Ring study", exact: true })).toBeVisible();
  await expect(inspector.getByRole("button", { name: en.studio.ornaments.rule, exact: true })).toBeVisible();
  await page.getByRole("button", { name: en.export, exact: true }).click();
  const poster = page.waitForEvent("download");
  await page.getByRole("button", { name: /PNG.*1080.*1350/ }).click();
  const png = await readFile(await (await poster).path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350]);
});

test("applies a brand template from Review, exports the edit, and undoes bulk applications", async ({
  page, arabicBrand,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const client = createDatabaseClient(databaseUrl);
  const { db, close } = openJobDatabase(databaseUrl);
  const boss = createBoss(databaseUrl, { consumer: false });
  const storage = createStorage(arabicBrand);
  const batch = randomUUID();
  const variant = randomUUID();
  const attempt = randomUUID();
  const product = randomUUID();
  const reference = randomUUID();
  const source = objectKey(arabicBrand, "variants", attempt, "original.png");
  const bytes = Buffer.from(sampleSourcePng, "base64");
  const arName = "خاتم ذهبي";
  const enName = "Gold ring";
  const arTemplates = messages.Templates;
  const enTemplates = english.Templates;
  let started = false;
  let connected = false;
  try {
    await client.connect();
    connected = true;
    const image = await storage.putImage({ key: source, bytes, contentType: "image/png" });
    await client.query("insert into products (id, brand_id, sku, image, name_ar, name_en) values ($1,$2,$3,$4,$5,$6)",
      [product, arabicBrand, "GOLD-01", image, arName, enName]);
    await client.query('insert into "references" (id, brand_id, file_name, image) values ($1,$2,$3,$4)',
      [reference, arabicBrand, "template-reference.png", image]);
    await client.query(`insert into batches (id, brand_id, variants_per_product, primary_provider, vision_provider, status)
      values ($1,$2,1,'codex','codex','completed')`, [batch, arabicBrand]);
    await client.query("insert into batch_products (batch_id, product_id, brand_id) values ($1,$2,$3)", [batch, product, arabicBrand]);
    await client.query(`insert into variants (id, batch_id, product_id, reference_id, position, prompt_snapshot, status)
      values ($1,$2,$3,$4,1,'Display ring','completed')`, [variant, batch, product, reference]);
    await client.query(`insert into attempts (id, variant_id, provider, model, status, estimated_cost_usd, output)
      values ($1,$2,'codex','fake','succeeded',0,$3)`, [attempt, variant, image]);
    await client.query("update variants set selected_attempt_id = $1 where id = $2", [attempt, variant]);
    await client.query("insert into review_decisions (variant_id, attempt_id, action) values ($1,$2,'approve')", [variant, attempt]);
    await boss.start();
    started = true;
    await createJobQueues(boss);
    const handler = createJobHandler(db, { ...process.env, PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" }, boss);
    await boss.work("apply-template", async ([job]) => handler("apply-template", job));
    await boss.work("export-zip", async ([job]) => handler("export-zip", job));

    const query = new URLSearchParams({ key: source, variantId: variant, attemptId: attempt, from: "batch" });
    await page.goto(`/canvas/open?${query}`);
    await expect(page).toHaveURL(/\/canvas\/[0-9a-f-]+\?from=batch/);
    const editor = page.url();
    const rail = page.getByRole("navigation", { name: ar.toolRail });
    const inspector = page.getByRole("complementary", { name: ar.inspector });
    await rail.getByRole("button", { name: ar.tools.text, exact: true }).click();
    for (const text of ["Arabic label", "English label"]) {
      await page.getByRole("button", { name: ar.addText, exact: true }).click();
      const input = inspector.getByRole("textbox", { name: ar.textContent });
      await expect(input).toHaveValue(ar.defaultText);
      await autosave(page, () => input.fill(text));
    }
    await page.getByRole("button", { name: ar.saveTemplate, exact: true }).click();
    const save = page.getByRole("dialog", { name: arTemplates.save });
    await save.getByRole("textbox", { name: arTemplates.name }).fill("Bilingual ring");
    for (const text of ["Arabic label", "English label"]) {
      await save.getByRole("combobox", { name: new RegExp(text) }).selectOption("productName");
    }
    await save.getByRole("combobox", { name: arTemplates.valueLanguage, exact: true }).last().selectOption("en");
    await save.getByRole("button", { name: arTemplates.save, exact: true }).click();
    const template = page.getByRole("button", { name: arTemplates.applyNamed.replace("{name}", "Bilingual ring") });
    await expect(template).toBeVisible({ timeout: 15_000 });
    await template.click();
    for (const name of [arName, enName]) {
      await expect(inspector.getByRole("button", { name: new RegExp(name) })).toBeVisible({ timeout: 30_000 });
    }
    await page.getByRole("button", { name: messages.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByRole("complementary", { name: en.inspector }).getByRole("button", { name: new RegExp(enName) })).toBeVisible();

    const templateEditor = new URL(editor);
    const designId = templateEditor.pathname.split("/").at(-1);
    const versionBeforeBulk = await client.query<{ current_version: number }>("select current_version from canvas_designs where id = $1", [designId]);
    await page.goto(`/batches/${batch}?provider=codex`);
    await page.getByRole("button", { name: enTemplates.apply, exact: true }).click();
    const bulk = page.getByRole("dialog", { name: enTemplates.apply });
    await bulk.getByRole("combobox", { name: enTemplates.choose }).selectOption({ label: "Bilingual ring" });
    await expect(bulk.getByRole("combobox", { name: enTemplates.scope })).toHaveValue("filtered");
    await bulk.getByRole("button", { name: enTemplates.apply, exact: true }).click();
    const openApplied = page.getByRole("link", { name: enTemplates.openEditor });
    await expect(openApplied).toHaveAttribute("href",
      new RegExp(`^${templateEditor.pathname}\\?from=template&application=`), { timeout: 30_000 });
    const resultsUrl = page.url();
    await openApplied.click();
    await expect(page.getByRole("complementary", { name: en.inspector })
      .getByRole("button", { name: new RegExp(enName) })).toBeVisible();
    const preview = await page.waitForFunction(() => {
      type Artboard = {
        getAbsolutePosition(): { x: number; y: number };
        getAbsoluteScale(): { x: number };
        clipWidth(): number;
        clipHeight(): number;
        toDataURL(config: { x: number; y: number; width: number; height: number; pixelRatio: number }): string;
      };
      const konva = (window as Window & {
        Konva?: { stages: { findOne(selector: string): Artboard | undefined }[] };
      }).Konva;
      const board = konva?.stages.map((stage) => stage.findOne(".canvas-artboard")).find(Boolean);
      if (!board) return;
      const position = board.getAbsolutePosition();
      const scale = board.getAbsoluteScale().x;
      return board.toDataURL({
        ...position,
        width: board.clipWidth() * scale + 1e-6,
        height: board.clipHeight() * scale + 1e-6,
        pixelRatio: 1 / scale,
      });
    });
    const dataUrl = await preview.jsonValue();
    if (!dataUrl) throw new Error("The applied design's editor preview is missing");
    const browserPng = Buffer.from(dataUrl.split(",")[1], "base64");
    await page.getByRole("button", { name: en.export, exact: true }).click();
    const exported = page.waitForEvent("download");
    await page.getByRole("button", { name: /PNG.*1080.*1350/ }).click();
    const download = await exported;
    expect(download.suggestedFilename()).toBe("canvas-1080x1350.png");
    const serverPng = await readFile((await download.path())!);
    const parity = await pngDifference(browserPng, serverPng, 1080, 1350);
    expect(parity.different).toBeLessThan(0.025);
    expect(parity.mean).toBeLessThan(3);

    await page.goto(resultsUrl);
    await page.getByRole("button", { name: enTemplates.undo }).click();
    await expect(page.getByText(enTemplates.undone)).toBeVisible();

    const review = `/review?batch=${batch}&decision=approved`;
    for (const [locale, copy] of [["en", english], ["ar", messages]] as const) {
      await page.goto(review);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      const filtered = page.getByRole("button", { name: copy.Templates.applyFiltered, exact: true });
      await expect(filtered).toBeEnabled();
      if (locale === "en") {
        await page.locator(`#review-${variant}`).focus();
        await page.keyboard.press("x");
      }
      const action = locale === "en" ? copy.Templates.apply : copy.Templates.applyFiltered;
      const apply = page.getByRole("button", { name: action, exact: true });
      await apply.click();
      const picker = page.getByRole("dialog", { name: action, exact: true });
      await picker.getByRole("combobox", { name: copy.Templates.choose })
        .selectOption({ label: "Bilingual ring" });
      await page.screenshot({ path: testInfo.outputPath(`review-template-${locale}.png`) });
      if (locale === "en") {
        await page.keyboard.press("Escape");
        await expect(apply).toBeFocused();
        await page.getByRole("button", { name: copy.Shell.switchLanguage }).click();
        await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      } else {
        await picker.getByRole("button", { name: copy.Templates.apply, exact: true }).click();
      }
    }
    const appliedFromReview = page.getByRole("link", { name: arTemplates.openEditor });
    await expect(appliedFromReview).toBeVisible({ timeout: 30_000 });
    const reviewApplicationUrl = page.url();
    await expect(page.getByRole("progressbar", { name: arTemplates.progress })).toHaveAttribute("value", "1");

    let zipId: string | null = null;
    for (const [locale, copy] of [["ar", messages], ["en", english]] as const) {
      await page.goto(review);
      await page.getByRole("button", { name: copy.Export.batch, exact: true }).click();
      const zipDialog = page.getByRole("dialog", { name: copy.Export.title });
      await expect(zipDialog.getByRole("radio", { name: new RegExp(copy.Export.edited) })).toBeChecked();
      await expect(zipDialog.getByText(copy.Export.editedFallback)).toBeVisible();
      await expect(zipDialog.getByRole("checkbox", { name: "1080 × 1350" })).toBeChecked();
      await page.screenshot({ path: testInfo.outputPath(`review-edited-export-${locale}.png`) });
      if (locale === "ar") {
        await zipDialog.getByRole("button", { name: copy.Export.cancel }).click();
        await page.getByRole("button", { name: copy.Shell.switchLanguage }).click();
        await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
      } else {
        await zipDialog.getByRole("button", { name: copy.Export.build }).click();
        const downloadZip = zipDialog.getByRole("link", { name: copy.Export.download });
        await expect(downloadZip).toBeVisible({ timeout: 30_000 });
        await page.reload();
        await expect(downloadZip).toBeVisible();
        zipId = new URL(page.url()).searchParams.get("export");
        const [zip] = await Promise.all([page.waitForEvent("download"), downloadZip.click()]);
        const files = readStoredZip(await readFile(await zip.path()));
        const filename = "GOLD-01_1_4x5_edited.jpg";
        expect([...files.keys()]).toEqual([filename, "metadata.csv"]);
        expect(files.get("metadata.csv")!.toString("utf8")).toMatch(/,edited,1080x1350\r\n$/);
        const difference = await pngDifference(serverPng, files.get(filename)!, 1080, 1350);
        expect(difference.different).toBeLessThan(0.025);
        expect(difference.mean).toBeLessThan(3);
      }
    }

    await page.goto(reviewApplicationUrl);
    await page.getByRole("button", { name: enTemplates.undo }).click();
    await expect(page.getByText(enTemplates.undone)).toBeVisible();
    expect(zipId).toBeTruthy();
    await page.goto(`/export?export=${zipId}`);
    await expect(page.locator("main").getByRole("alert")).toHaveText(english.Export.errors.stale);

    const versionAfterUndo = await client.query("select current_version from canvas_designs where id = $1", [designId]);
    expect(versionAfterUndo.rows).toEqual(versionBeforeBulk.rows);
    expect((await client.query("select action from review_decisions where attempt_id = $1", [attempt])).rows)
      .toEqual([{ action: "approve" }]);
    expect((await client.query("select id from spend_ledger where attempt_id = $1 and operation = 'locate-product'", [attempt])).rowCount).toBe(1);
    expect(Buffer.from((await storage.get(source)).bytes)).toEqual(bytes);
    expect(errors).toEqual([]);
  } finally {
    try {
      if (started) await boss.stop();
      if (connected) {
        const exports = await db.query.exports.findMany({
          where: (table, { eq }) => eq(table.brandId, arabicBrand),
          columns: { fileKey: true, stagingKey: true },
        });
        for (const { fileKey, stagingKey } of exports) {
          for (const key of [fileKey, stagingKey]) if (key) await storage.delete(key);
        }
        const previews = await client.query<{ key: string | null }>(`select preview_key as key from design_templates where brand_id = $1
          union all select i.thumbnail_key from template_application_items i
          join template_applications a on a.id = i.application_id where a.brand_id = $1`, [arabicBrand]);
        for (const { key } of previews.rows) if (key) await storage.delete(key);
        await client.query("delete from template_applications where brand_id = $1", [arabicBrand]);
        await client.query("delete from canvas_designs where source_key = $1", [source]);
        await client.query("delete from spend_ledger where batch_id = $1", [batch]);
        await client.query("delete from review_decisions where variant_id = $1", [variant]);
        await client.query("update variants set selected_attempt_id = null where id = $1", [variant]);
        await client.query("delete from attempts where id = $1", [attempt]);
        await client.query("delete from variants where id = $1", [variant]);
        await client.query("delete from batches where id = $1", [batch]);
        await client.query("delete from products where id = $1", [product]);
        await client.query('delete from "references" where id = $1', [reference]);
      }
      await storage.delete(source);
      await storage.delete(`${arabicBrand}/variants/${attempt}/thumbnails/original.png.webp`);
    } finally {
      storage.close();
      await close();
      await client.end();
    }
  }
});
