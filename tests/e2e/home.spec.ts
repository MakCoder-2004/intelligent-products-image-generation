import { expect, test } from "@playwright/test";

test("home loads without browser errors", async ({ page }) => {
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const response = await page.goto("/");

  expect(response?.ok()).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Intelligent Products Image Generation" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
