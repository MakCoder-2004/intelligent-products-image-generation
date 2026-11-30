import { listProducts } from "@ipig/db";
import { listProductCategories } from "@ipig/db/product-queries";
import { createStorage } from "@ipig/db/storage";
import { getFormatter, getTranslations } from "next-intl/server";
import { getActiveBrands, getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { effectiveStudioProvider } from "../../../brand/studio-provider";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import { ProductLibrary } from "./product-library";
import styles from "./products.module.css";

async function loadLibrary(brandId: string) {
  const { rows, categories, defaultProvider } = await withDatabase(async (db) => ({
    rows: await listProducts(db, brandId),
    categories: await listProductCategories(db),
    defaultProvider: await effectiveStudioProvider(db),
  }));
  if (!rows.length) return { products: [], categories, defaultProvider };
  const storage = createStorage(brandId);
  try {
    const products = await Promise.all(
      rows.map(
        async ({
          id,
          sku,
          image,
          suggestedCategoryId,
          categoryId,
          categoryConfidence,
          attributes,
        }) => ({
          id,
          sku,
          suggestedCategoryId,
          categoryId,
          categoryConfidence,
          attributes,
          thumbnail: await storage.signedUrl(image.thumbnail.key),
        }),
      ),
    );
    return { products, categories, defaultProvider };
  } finally {
    storage.close();
  }
}

export default async function ProductsPage() {
  const [t, brandId, brands, format] = await Promise.all([
    getTranslations("Products"),
    getSelectedBrandId(),
    getActiveBrands(),
    getFormatter(),
  ]);
  const { products, categories, defaultProvider } = brandId
    ? await loadLibrary(brandId)
    : { products: [], categories: [], defaultProvider: "openai" as const };
  const brandName = brands.find(({ id }) => id === brandId)?.name;
  const header = (
    <ShellHeader
      title={t("title")}
      heading={
        <div className={styles.heading}>
          {brandName && <bdi className={styles.hint}>{brandName}</bdi>}
          <h1 className={shell.title}>
            {t("title")}{" "}
            <bdi dir="ltr" className={styles.total}>
              {format.number(products.length)}
            </bdi>
          </h1>
        </div>
      }
    />
  );
  return (
    <main className={`${shell.main} ${styles.page}`} id="main-content" tabIndex={-1}>
      {brandId ? (
        <ProductLibrary
          key={brandId}
          brandId={brandId}
          products={products}
          categories={categories}
          header={header}
          defaultProvider={defaultProvider}
        />
      ) : (
        <>
          {header}
          <p className={shell.emptyState}>{t("noBrand")}</p>
        </>
      )}
    </main>
  );
}
