import { createBrand, listCategories, schema, type Database } from "@ipig/db";
import { seedDefaultCategories } from "@ipig/db/seed/categories";
import { createStorage, objectKey } from "@ipig/db/storage";
import { and, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

const {
  attempts,
  batchProducts,
  batches,
  brands,
  products,
  qcResults,
  references,
  referenceCategories,
  reviewDecisions,
  spendLedger,
  styleRecipes,
  variants,
} = schema;

export async function batchFixture(db: Database, name: string, palette: string, matchCount = 3) {
  const brandId = randomUUID();
  const storage = createStorage(brandId);
  const files: string[] = [];
  const productInputs = new Map<
    string,
    { bytes: Buffer; target: string; uncertainty: string; category: string }
  >();
  const referenceInputs = new Map<
    string,
    { bytes: Buffer; composition: string; category: string }
  >();
  const codes = [
    { sku: "RING-01", category: "ring", metal: "Gold" },
    { sku: "BROOCH-02", category: "brooch", metal: "Silver" },
  ] as const;
  await seedDefaultCategories(db);
  const categories = await listCategories(db);
  await createBrand(db, { id: brandId, name, palette: { neutral: palette } });
  async function image(entity: string, id: string, color: string) {
    const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: color } })
      .png()
      .toBuffer();
    const stored = await storage.putImage({
      key: objectKey(brandId, entity, id, "source.png"),
      bytes,
      contentType: "image/png",
    });
    files.push(stored.key, stored.thumbnail.key);
    return { bytes, stored };
  }
  try {
    for (const { sku, category, metal } of codes) {
      const categoryRow = categories.find(({ slug }) => slug === category)!;
      const productId = randomUUID();
      const brandColorByte = palette.slice(1, 3);
      const source = await image(
        "products",
        productId,
        `#${brandColorByte}${category === "ring" ? "8710" : "49ac"}`,
      );
      const target = `${name} ${category} target`;
      const uncertainty = `Hidden ${category} underside in ${name}`;
      await db.insert(products).values({
        id: productId,
        brandId,
        sku,
        image: source.stored,
        categoryId: categoryRow.id,
        attributes: {
          status: "completed",
          jobId: randomUUID(),
          filename: `${sku}.png`,
          analysis: {
            target: {
              description: target,
              confidence: 0.95,
              ambiguous: false,
              evidence: [`Visible ${category} outline`],
            },
            category: { suggested: category, confidence: 0.95 },
            attributes: {
              description: target,
              metalColor: metal,
              stones: null,
              style: null,
              dominantColors: [metal],
            },
            incidental: [],
            uncertainties: [uncertainty],
          },
        },
      });
      productInputs.set(productId, { bytes: source.bytes, target, uncertainty, category });
      const shotType = category === "ring" ? "Macro on surface" : "Close-up on fabric";
      for (let index = 0; index < matchCount; index++) {
        const id = randomUUID();
        const fileName = `${category}-reference-${index + 1}.png`;
        const composition = `${name} ${fileName} composition`;
        const referenceColor = `#${brandColorByte}${category === "ring" ? "82" : "35"}${(index + 16).toString(16)}`;
        const reference = await image("references", id, referenceColor);
        await db
          .insert(references)
          .values({
            id,
            brandId,
            fileName,
            image: reference.stored,
            extractionStatus: "completed",
          });
        await db
          .insert(referenceCategories)
          .values({ referenceId: id, categoryId: categoryRow.id });
        await db.insert(styleRecipes).values({
          referenceId: id,
          recipe: {
            shotType,
            composition,
            lighting: "Soft daylight",
            recolorSlots: [{ kind: "background", surface: "Paper", paletteSlot: "neutral" }],
          },
        });
        referenceInputs.set(id, { bytes: reference.bytes, composition, category });
      }
    }
  } finally {
    storage.close();
  }
  return { brandId, files, productInputs, referenceInputs, palette };
}

export async function removeBatchFixture(
  db: Database,
  fixture: Awaited<ReturnType<typeof batchFixture>>,
) {
  const { brandId, files } = fixture;
  const storage = createStorage(brandId);
  try {
    const batchesForBrand = await db.query.batches.findMany({
      where: eq(batches.brandId, brandId),
      columns: { id: true },
    });
    for (const batch of batchesForBrand) {
      const members = await db.query.variants.findMany({
        where: eq(variants.batchId, batch.id),
        columns: { id: true },
      });
      const variantIds = members.map(({ id }) => id);
      await db.delete(spendLedger).where(eq(spendLedger.batchId, batch.id));
      if (variantIds.length) {
        const history = await db.query.attempts.findMany({
          where: inArray(attempts.variantId, variantIds),
        });
        for (const attempt of history) {
          await db.delete(qcResults).where(eq(qcResults.attemptId, attempt.id));
          if (attempt.output) files.push(attempt.output.key, attempt.output.thumbnail.key);
        }
        await db.delete(reviewDecisions).where(inArray(reviewDecisions.variantId, variantIds));
        await db
          .update(variants)
          .set({ selectedAttemptId: null })
          .where(eq(variants.batchId, batch.id));
        await db.delete(attempts).where(inArray(attempts.variantId, variantIds));
        await db.delete(variants).where(eq(variants.batchId, batch.id));
      }
      await db
        .delete(batchProducts)
        .where(and(eq(batchProducts.batchId, batch.id), eq(batchProducts.brandId, brandId)));
      await db.delete(batches).where(eq(batches.id, batch.id));
    }
    await db.delete(references).where(eq(references.brandId, brandId));
    await db.delete(products).where(eq(products.brandId, brandId));
    await db.delete(brands).where(eq(brands.id, brandId));
    await Promise.all(files.map((file) => storage.delete(file)));
  } finally {
    storage.close();
  }
}
