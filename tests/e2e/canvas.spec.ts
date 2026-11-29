import { expect, test, type Page } from "@playwright/test";
import messages from "../../apps/web/messages/ar.json" with { type: "json" };
import english from "../../apps/web/messages/en.json" with { type: "json" };
import { sampleSourcePng } from "../../packages/canvas/src/samples";

const ar = messages.Canvas;
const en = english.Canvas;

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
        response.url().endsWith("/document") && response.request().postDataJSON()?.action === "save",
    ),
    edit(),
  ]);
  expect(response.ok()).toBe(true);
}

test("opens a stored image, saves an Arabic edit, and restores canvas versions", async ({
  page,
}) => {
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
  const textTool = rail.getByRole("button", { name: ar.tools.text, exact: true });
  await expect(textTool).toBeEnabled();
  await textTool.click();
  await expect(textTool).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: ar.addText, exact: true }).click();
  const firstEdit = "مجموعة الخواتم";
  const secondEdit = "تفاصيل الموسم";
  const text = inspector.getByRole("textbox", { name: ar.textContent });
  await autosave(page, () => text.fill(firstEdit));
  await expect(status).toContainText(ar.saveState.saved);

  await page.goto(`/dev/canvas?id=${id}`);
  await page.getByRole("link", { name: ar.dev.openEditor, exact: true }).click();
  await expect(page).toHaveURL(editorUrl);
  const originalLayer = inspector.getByRole("button", { name: new RegExp(firstEdit) });
  await expect(originalLayer).toBeVisible();
  await originalLayer.click();
  await expect(inspector.getByRole("textbox", { name: ar.textContent })).toHaveValue(firstEdit);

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
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await history.getByRole("button", { name: ar.close, exact: true }).click();
  await expect(originalLayer).toBeVisible();
  await expect(inspector.getByRole("button", { name: new RegExp(secondEdit) })).toHaveCount(0);

  await page.getByRole("button", { name: ar.history, exact: true }).click();
  await history.getByRole("button", { name: ar.revert, exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(3);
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
