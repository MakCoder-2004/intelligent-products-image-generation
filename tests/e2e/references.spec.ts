import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { registerJobWorkers } from "../../apps/worker/src/jobs.ts";
import ar from "../../apps/web/messages/ar.json" with { type: "json" };
import en from "../../apps/web/messages/en.json" with { type: "json" };
import { envSchema, planVariants } from "../../packages/core/src/index.ts";
import { createBrand, createDatabaseClient, listReferences } from "../../packages/db/src/index.ts";
import { createBoss, createJobQueues, openJobDatabase } from "../../packages/db/src/jobs.ts";
import { listPlannerReferences } from "../../packages/db/src/reference-queries.ts";
import { defaultCategories, seedDefaultCategories } from "../../packages/db/src/seed/categories.ts";
import { createStorage } from "../../packages/db/src/storage.ts";

test("uploads references, extracts recipes, and supplies saved edits to the planner", async ({
  page,
}) => {
  test.setTimeout(60_000);
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const { db, close } = openJobDatabase(databaseUrl);
  const boss = createBoss(databaseUrl, { consumer: false });
  const brand = await createBrand(db, { name: `Reference test ${randomUUID()}` });
  const image = readFileSync(
    new URL("../../packages/canvas/visual/baselines/arabic-text.png", import.meta.url),
  );
  const main = page.getByRole("main");
  const ring = defaultCategories[0].nameAr;
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  try {
    await seedDefaultCategories(db);
    await boss.start();
    await createJobQueues(boss);
    await registerJobWorkers(boss, db, { PROVIDER_MODE: "fake", FAKE_PROVIDER_SCENARIO: "ok" });

    await page.goto("/");
    await page.context().addCookies([{ name: "BRAND_ID", value: brand.id, url: page.url() }]);
    await page.goto("/references");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      main.getByRole("heading", { name: new RegExp(ar.References.title) }),
    ).toBeVisible();
    await main.getByRole("combobox", { name: ar.References.provider }).selectOption("codex");
    await main.locator('input[type="file"]').setInputFiles([
      { name: "paper.png", mimeType: "image/png", buffer: image },
      { name: "second.png", mimeType: "image/png", buffer: image },
      { name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") },
    ]);
    await expect(main.getByRole("alert")).toContainText(ar.References.uploadErrors.type);
    await expect(main.getByText(ar.References.statuses.completed, { exact: true })).toHaveCount(2, {
      timeout: 20_000,
    });
    const uploaded = await listReferences(db, brand.id);
    expect(uploaded).toHaveLength(2);
    expect(new Set(uploaded.map(({ extractionJobId }) => extractionJobId)).size).toBe(2);
    for (const reference of uploaded) {
      if (!reference.extractionJobId) throw new Error("Missing extraction job");
      const jobId = reference.extractionJobId;
      await expect
        .poll(() => boss.getJobById("extract-recipe", jobId))
        .toMatchObject({
          state: "completed",
          data: { provider: "codex", referenceId: reference.id },
        });
    }

    const paper = uploaded.find(({ fileName }) => fileName === "paper.png");
    await main.getByRole("link", { name: /paper\.png/ }).click();
    // Edits made before the detail route commits are lost when its editor mounts.
    await page.waitForURL(`**/references/${paper?.id}`);
    const arabicEditor = page.getByRole("complementary", { name: ar.References.recipe });
    const arabicPalette = arabicEditor.getByRole("list", {
      name: new RegExp(ar.References.extractedPalette),
    });
    await expect(arabicPalette.getByRole("listitem")).toHaveCount(1);
    const fabric = arabicEditor.getByRole("group", {
      name: new RegExp(ar.References.slot.replace("{number}", "[2٢]")),
    });
    // The second fake slot is fabric, marked absent and without evidence.
    await fabric.getByLabel(ar.References.fields.slotStatus).selectOption("observed");
    await arabicEditor.getByRole("button", { name: ar.References.save }).click();
    await expect(fabric.getByRole("alert")).toHaveText(ar.References.fieldErrors.evidence);
    await expect(fabric.getByLabel(ar.References.fields.slotEvidence)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await fabric.getByLabel(ar.References.fields.slotEvidence).fill("Visible woven texture");
    await arabicEditor.getByRole("button", { name: ar.References.save }).click();
    await expect(arabicEditor.getByText(ar.References.feedback.saved)).toBeVisible();
    // The preview reflects the saved recipe after the page refresh, which can be slow under test load.
    await expect(arabicPalette.getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });

    await main.getByRole("button", { name: ar.Shell.switchLanguage }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    const editor = page.getByRole("complementary", { name: en.References.recipe });
    await expect(editor.getByText("fake-codex-vision")).toBeVisible();
    await expect(
      editor.getByRole("list", { name: new RegExp(en.References.extractedPalette) }),
    ).toBeVisible();
    const ringTag = editor.getByRole("checkbox", { name: ring, exact: true });
    await ringTag.check();
    await ringTag.evaluate((input: HTMLInputElement) => (input.value = "unknown-category"));
    await editor.getByRole("button", { name: en.References.save }).click();
    await expect(editor.getByRole("alert")).toHaveText(en.References.fieldErrors.categories);
    await ringTag.evaluate((input: HTMLInputElement) => (input.value = "ring"));
    await editor.locator('[name="shotType"]').fill("Macro on surface");
    await editor.getByLabel(en.References.fields.composition).fill("Off-center on folded paper");
    await editor.getByLabel(en.References.fields.hasText).check();
    await editor.getByRole("button", { name: en.References.save }).click();
    await expect(editor.getByText(en.References.feedback.saved)).toBeVisible();
    await page.reload();
    await expect(editor.getByLabel(en.References.fields.composition)).toHaveValue(
      "Off-center on folded paper",
    );
    await expect(editor.getByRole("checkbox", { name: ring, exact: true })).toBeChecked();

    const references = await listPlannerReferences(db, brand.id);
    const result = planVariants({
      product: { id: "p", confirmedCategory: "ring", description: "Ring" },
      references,
      brand: { name: brand.name, palette: {} },
      categoryRule: { category: "ring", shots: [{ shotType: "Macro on surface" }] },
      variantCount: 1,
    });
    expect(result.variants).toHaveLength(1);
    expect(result.variants[0].reference).toMatchObject({
      id: uploaded.find(({ fileName }) => fileName === "paper.png")?.id,
      categories: expect.arrayContaining(["ring"]),
      recipe: { composition: "Off-center on folded paper", hasText: true },
    });

    await main
      .getByRole("combobox", { name: en.References.shotFilter })
      .selectOption("Macro on surface");
    await expect(main.getByRole("link", { name: /second\.png/ })).toHaveCount(0);
    await editor.getByRole("button", { name: en.References.archive }).click();
    await expect(main.getByRole("link", { name: /paper\.png/ })).toHaveCount(0);
    expect(await listPlannerReferences(db, brand.id)).toHaveLength(1);
    expect(browserErrors).toEqual([]);
  } finally {
    // Print browser errors so a run that times out still shows what broke.
    if (browserErrors.length) console.error(browserErrors.join("\n"));
    try {
      await boss.stop({ graceful: false });
      const storage = createStorage(brand.id);
      try {
        const rows = await listReferences(db, brand.id);
        await Promise.all(
          rows.flatMap(({ image }) => [
            storage.delete(image.key),
            storage.delete(image.thumbnail.key),
          ]),
        );
      } finally {
        storage.close();
      }
    } finally {
      const client = createDatabaseClient(databaseUrl);
      try {
        await client.connect();
        await client.query('delete from "references" where brand_id = $1', [brand.id]);
        await client.query("delete from brands where id = $1", [brand.id]);
      } finally {
        await client.end();
        await close();
      }
    }
  }
});
