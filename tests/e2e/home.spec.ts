import { expect, test } from "@playwright/test";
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
  await expect(rail.getByRole("link", { name: ar.Pages.references.title, exact: true })).toHaveAttribute(
    "href",
    "/references",
  );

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
