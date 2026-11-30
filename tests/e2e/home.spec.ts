import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { envSchema } from "../../packages/core/src/index.ts";
import { createDatabaseClient } from "../../packages/db/src/index.ts";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };

test("the studio shell loads in Arabic and remembers the switch to English", async ({ page }) => {
  const errors: string[] = [];
  const extensionAttributes = {
    "cz-shortcut-listen": "true",
    "data-new-gr-c-s-check-loaded": "14.1351.0",
    "data-gr-ext-installed": "",
  };

  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((attributes) => {
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      for (const [name, value] of Object.entries(attributes)) {
        document.body.setAttribute(name, value);
      }
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  }, extensionAttributes);

  const response = await page.goto("/");

  expect(response?.ok()).toBe(true);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: ar.Pages.overview.title })).toBeVisible();
  for (const [name, value] of Object.entries(extensionAttributes)) {
    await expect(page.locator("body")).toHaveAttribute(name, value);
  }
  const rail = page.getByRole("navigation", { name: ar.Shell.navigation });
  await expect(rail.getByRole("link", { name: ar.Pages.overview.title })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    rail.getByRole("link", { name: ar.Pages.references.title, exact: true }),
  ).toHaveAttribute("href", "/references");

  await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("heading", { name: en.Pages.overview.title })).toBeVisible();

  await page.reload();
  await expect(html).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("navigation", { name: en.Shell.navigation })).toBeVisible();
  for (const [name, value] of Object.entries(extensionAttributes)) {
    await expect(page.locator("body")).toHaveAttribute(name, value);
  }
  expect(errors).toEqual([]);
});

test("saves the primary provider and selected models in Arabic and English", async ({
  page,
}, testInfo) => {
  if (existsSync(".env")) process.loadEnvFile();
  const url = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const client = createDatabaseClient(url);
  await client.connect();
  const primary = await client.query<{ primary_provider: string }>(
    "select primary_provider from studio_preferences where id = 'studio'",
  );
  const settings = await client.query<{
    provider: string;
    image_model: string | null;
    vision_model: string | null;
  }>("select provider, image_model, vision_model from provider_settings");
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  try {
    await page.goto("/settings");
    const form = page.locator("main form").filter({ has: page.locator('select[name="primary"]') });
    await expect(
      page.getByRole("heading", { name: ar.StudioSettings.title, exact: true }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const primaryDropdown = form.locator('select[name="primary"]');
    const arrowInsets = () =>
      primaryDropdown.evaluate((element) => {
        const control = element.getBoundingClientRect();
        const arrow = element.parentElement!.querySelector("svg")!.getBoundingClientRect();
        return { start: arrow.left - control.left, end: control.right - arrow.right };
      });
    const rtl = await arrowInsets();
    expect(rtl.start).toBeGreaterThan(8);
    expect(rtl.start).toBeLessThan(20);
    expect(rtl.end).toBeGreaterThan(rtl.start);
    await primaryDropdown.selectOption("codex");
    await form.locator('select[name="codex-vision"]').selectOption("gpt-6-luna");
    await form.locator('select[name="openai-image"]').selectOption("gpt-image-2.5-flare");
    await form.getByRole("button", { name: ar.StudioSettings.save }).click();
    await expect(form.getByRole("status")).toHaveText(ar.StudioSettings.saved);
    await page.screenshot({ path: testInfo.outputPath("settings-ar.png"), fullPage: true });

    await page.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.reload();
    await expect(form.getByLabel(en.StudioSettings.primary)).toHaveValue("codex");
    const ltr = await arrowInsets();
    expect(ltr.end).toBeGreaterThan(8);
    expect(ltr.end).toBeLessThan(20);
    expect(ltr.start).toBeGreaterThan(ltr.end);
    await expect(form.locator('select[name="codex-vision"]')).toHaveValue("gpt-6-luna");
    await expect(form.locator('select[name="openai-image"]')).toHaveValue("gpt-image-2.5-flare");
    await page.screenshot({ path: testInfo.outputPath("settings-en.png"), fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(form.getByRole("button", { name: en.StudioSettings.save })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    expect(errors).toEqual([]);
  } finally {
    try {
      const previous = primary.rows[0];
      if (previous)
        await client.query(
          "update studio_preferences set primary_provider = $1 where id = 'studio'",
          [previous.primary_provider],
        );
      else await client.query("delete from studio_preferences where id = 'studio'");
      for (const provider of ["codex", "openai"]) {
        const row = settings.rows.find((setting) => setting.provider === provider);
        if (row)
          await client.query(
            "update provider_settings set image_model = $1, vision_model = $2 where provider = $3",
            [row.image_model, row.vision_model, provider],
          );
        else
          await client.query(
            "delete from provider_settings where provider = $1 and budget_cap_usd is null",
            [provider],
          );
      }
    } finally {
      await client.end();
    }
  }
});
