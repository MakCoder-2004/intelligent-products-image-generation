"use server";

import {
  productAttributesSchema,
  categorySlugSchema,
  productSkuSchema,
  productTargetSchema,
} from "@ipig/core";
import {
  approveNewProductCategory,
  confirmProductSuggestions,
  retryProductAnalysis,
  saveProductDetails,
  setProductCategory,
} from "@ipig/db/product-queries";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { getAnalysisProducer } from "./analysis-queue";

const brand = { brandId: z.uuid() };
const product = { ...brand, productId: z.uuid() };
const confirmSchema = z.object({
  ...brand,
  selection: z.union([
    z.object({ ids: z.array(z.uuid()).min(1).max(10_000) }),
    z.object({ highConfidence: z.literal(true) }),
  ]),
});
const categorySchema = z.object({ ...product, slug: categorySlugSchema });
const detailSchema = z.object({
  ...product,
  sku: productSkuSchema,
  nameAr: z.string().trim().min(1).max(200).nullable().optional(),
  nameEn: z.string().trim().min(1).max(200).nullable().optional(),
  price: z.string().regex(/^\d{1,8}(?:\.\d{1,6})?$/).nullable().optional(),
  attributes: productAttributesSchema.optional(),
  resolvedTarget: productTargetSchema.optional(),
});
const retrySchema = z.object(product);

export async function retryAnalysis(input: unknown) {
  const parsed = retrySchema.safeParse(input);
  if (!parsed.success) return { error: "retryFailed" as const };
  const { brandId, productId } = parsed.data;
  try {
    if (brandId !== (await getSelectedBrandId())) return { error: "brandChanged" as const };
    const boss = await getAnalysisProducer();
    if (!(await withDatabase((db) => retryProductAnalysis(db, boss, brandId, productId)))) {
      return { error: "retryFailed" as const };
    }
    // Let the client refresh the route after the enqueue request settles.
    return { queued: true as const };
  } catch (error) {
    console.error("Product analysis retry failed:", error);
    return { error: "retryFailed" as const };
  }
}

export async function bulkConfirmProducts(input: unknown) {
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return { error: "saveFailed" as const };
  const { brandId, selection } = parsed.data;
  try {
    if (brandId !== (await getSelectedBrandId())) return { error: "brandChanged" as const };
    const count = await withDatabase((db) => confirmProductSuggestions(db, brandId, selection));
    revalidatePath("/products");
    return { count };
  } catch (error) {
    console.error("Category confirmation failed:", error);
    return { error: "saveFailed" as const };
  }
}

export async function correctProductCategory(input: unknown) {
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return { error: "saveFailed" as const };
  const { brandId, productId, slug } = parsed.data;
  try {
    if (brandId !== (await getSelectedBrandId())) return { error: "brandChanged" as const };
    if (!(await withDatabase((db) => setProductCategory(db, brandId, productId, slug)))) {
      return { error: "saveFailed" as const };
    }
    revalidatePath("/products");
    revalidatePath(`/products/${productId}`);
    return { saved: true as const };
  } catch (error) {
    console.error("Category correction failed:", error);
    return { error: "saveFailed" as const };
  }
}

export async function createSuggestedProductCategory(input: unknown) {
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return { error: "saveFailed" as const };
  const { brandId, productId, slug } = parsed.data;
  try {
    if (brandId !== (await getSelectedBrandId())) return { error: "brandChanged" as const };
    if (!(await withDatabase((db) => approveNewProductCategory(db, brandId, productId, slug)))) {
      return { error: "saveFailed" as const };
    }
    revalidatePath("/categories");
    revalidatePath("/products");
    revalidatePath(`/products/${productId}`);
    return { saved: true as const };
  } catch (error) {
    console.error("Category creation failed:", error);
    return { error: "saveFailed" as const };
  }
}

const duplicateKey = z.object({ cause: z.object({ code: z.literal("23505") }) });

export async function editProductDetails(input: unknown) {
  const parsed = detailSchema.safeParse(input);
  if (!parsed.success) return { error: "invalidDetails" as const };
    const { brandId, productId, ...fields } = parsed.data;
  try {
    if (brandId !== (await getSelectedBrandId())) return { error: "brandChanged" as const };
    if (
      !(await withDatabase((db) =>
          saveProductDetails(db, brandId, productId, fields),
      ))
    ) {
      return { error: "saveFailed" as const };
    }
    revalidatePath("/products");
    revalidatePath(`/products/${productId}`);
    return { saved: true as const };
  } catch (error) {
    if (duplicateKey.safeParse(error).success) return { error: "duplicateSku" as const };
    console.error("Product details save failed:", error);
    return { error: "saveFailed" as const };
  }
}
