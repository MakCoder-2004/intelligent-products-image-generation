import { getBatchPlanning } from "@ipig/db/batch-queries";
import { listProductCategories } from "@ipig/db/product-queries";
import { createStorage } from "@ipig/db/storage";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { getActiveBrands, getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { effectiveStudioProvider } from "../../../../brand/studio-provider";
import shell from "../../shell.module.css";
import { startBatch } from "../actions";
import { batchGenerationMode, getBatchProviderOptions } from "../providers";
import { BatchForm } from "./batch-form";

export default async function NewBatchPage() {
  const [t, brandId, brands] = await Promise.all([
    getTranslations("Batches"),
    getSelectedBrandId(),
    getActiveBrands(),
  ]);
  const data = brandId
    ? await withDatabase(async (db) => {
        // The form and start action allocate from the same per-product shortlists.
        const planning = await getBatchPlanning(db, brandId, 6);
        if (!planning) return;
        const categories = await listProductCategories(db);
        const providers = await getBatchProviderOptions(db);
        const defaultProvider = await effectiveStudioProvider(db);
        return { planning, categories, providers, defaultProvider };
      })
    : undefined;

  if (!brandId || !data) {
    return (
      <main className={shell.main} id="main-content" tabIndex={-1}>
        <Link href="/batches">{t("title")}</Link>
        <h1 className={shell.title}>{t("newBatch")}</h1>
        <p className={shell.emptyState}>{t("noBrand")}</p>
      </main>
    );
  }
  const { planning, categories, providers, defaultProvider } = data;
  const mode = batchGenerationMode();
  const referenceIds = new Set(
    planning.plans.flatMap(({ plan }) => plan.variants.map(({ reference }) => reference.id)),
  );
  const thumbnails = new Map<string, string>();
  if (referenceIds.size) {
    const storage = createStorage(brandId);
    try {
      await Promise.all(
        [...referenceIds].map(async (id) => {
          const key = planning.library.get(id)?.image.thumbnail.key;
          if (key) thumbnails.set(id, await storage.signedUrl(key));
        }),
      );
    } finally {
      storage.close();
    }
  }
  return (
    <BatchForm
      key={brandId}
      brandId={brandId}
      brands={brands.map(({ id, name }) => ({ id, name }))}
      categories={categories}
      providers={providers}
      defaultProvider={defaultProvider}
      referenceCount={planning.referenceCount}
      untaggedReferenceCount={planning.untaggedReferenceCount}
      products={planning.plans.map(({ product, plan }) => ({
        id: product.id,
        sku: product.sku,
        category: product.confirmedCategory,
        analysis: "status" in product.attributes ? "analyzed" : "manual",
        references: plan.variants.map(({ reference, reasons }) => ({
          id: reference.id,
          shotType: reference.recipe.shotType,
          name: planning.library.get(reference.id)?.fileName,
          thumbnail: thumbnails.get(reference.id),
          reasons,
          feedback: reference.reviewFeedback,
        })),
      }))}
      available={providers.codex.enabled || providers.openai.enabled}
      ownerPresent={mode === "ownerPresent"}
      action={startBatch.bind(null, brandId, randomUUID())}
    />
  );
}
