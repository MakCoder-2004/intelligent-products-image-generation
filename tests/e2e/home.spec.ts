import { expect, test } from "@playwright/test";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };

test("the studio shell loads in Arabic and remembers the switch to English", async ({ page }) => {
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    // ColorZilla inserts this attribute as soon as the body is available.
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      document.body.setAttribute("cz-shortcut-listen", "true");
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });

  const response = await page.goto("/");

  expect(response?.ok()).toBe(true);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: ar.Pages.overview.title })).toBeVisible();
  await expect(page.locator("body[cz-shortcut-listen]")).toHaveCount(0);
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
  await expect(page.locator("body[cz-shortcut-listen]")).toHaveCount(0);
  expect(errors).toEqual([]);
});
