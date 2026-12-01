import {
  productLowConfidence,
  productNameFromFilename,
  productTargetNeedsConfirmation,
} from "@ipig/core";
import type { Product, listProductCategories } from "@ipig/db/product-queries";

export type ProductRow = Pick<
  Product,
  "id" | "sku" | "suggestedCategoryId" | "categoryId" | "categoryConfidence" | "attributes"
> & { thumbnail: string };
export type ProductCategory = Awaited<ReturnType<typeof listProductCategories>>[number];

export function categoryLabel(category: Pick<ProductCategory, "nameAr" | "nameEn">, locale: string) {
  return locale === "ar" || category.nameAr.toLowerCase() === category.nameEn.toLowerCase()
    ? category.nameAr
    : `${category.nameEn} · ${category.nameAr}`;
}

export function productReview(product: Omit<ProductRow, "thumbnail">, categories: ProductCategory[] = []) {
  const state = "status" in product.attributes ? product.attributes : undefined;
  const completed = state?.status === "completed" ? state : undefined;
  const targetNeedsConfirmation =
    !!completed && productTargetNeedsConfirmation(completed.analysis, completed.resolvedTarget);
  const classification = completed?.analysis.category.suggested;
  const suggestedId = product.suggestedCategoryId ?? categories.find(({ slug }) => slug === classification)?.id;
  const draft = completed?.analysis.category.proposal;
  const suggestionStatus =
    state?.status === "queued" || state?.status === "failed"
      ? state.status
      : targetNeedsConfirmation
        ? "ambiguous"
        : classification === "unsupported"
          ? "unsupported"
          : classification === "uncertain"
            ? "uncertain"
            : suggestedId
              ? "suggested"
              : draft ? "newCategory" : "uncategorized";
  const status = product.categoryId ? "confirmed" : suggestionStatus;
  const canCorrect = (!state || !!completed) && !targetNeedsConfirmation;
  const canConfirm = !product.categoryId && suggestionStatus === "suggested";
  const confidence = !state || completed ? product.categoryConfidence : null;
  const lowConfidence = confidence !== null && confidence < productLowConfidence;
  const attributes = completed
    ? (completed.editedAttributes ?? completed.analysis.attributes)
    : undefined;
  const filename = state?.filename ?? product.sku;
  const name = state ? productNameFromFilename(filename) || product.sku : product.sku;
  return {
    status,
    suggestionStatus,
    suggestedId,
    proposal: !product.categoryId && suggestionStatus === "newCategory" && draft && classification
      ? { ...draft, slug: classification }
      : undefined,
    canCorrect,
    canConfirm,
    confidence,
    lowConfidence,
    targetNeedsConfirmation,
    attributes,
    filename,
    name,
  } as const;
}

export type ProductCategoryReview = ReturnType<typeof productReview>;
