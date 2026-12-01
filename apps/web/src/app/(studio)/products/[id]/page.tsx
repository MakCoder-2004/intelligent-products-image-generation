import { productNameFromFilename, productTargetNeedsConfirmation } from "@ipig/core";
import { getBrandProduct, listProductCategories } from "@ipig/db/product-queries";
import { createStorage } from "@ipig/db/storage";
import { ArrowLeft } from "lucide-react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { WorkflowNotice, workflowStyles } from "../../../../components/workflow-notice";
import { ShellHeader } from "../../shell-header";
import shell from "../../shell.module.css";
import { categoryLabel, productReview } from "../library-data";
import { RefreshProduct } from "../refresh-product";
import { RetryAnalysisButton } from "../retry-analysis-button";
import { ProductEditor } from "./product-editor";
import { ProductCategoryEditor } from "./product-category-editor";
import styles from "../products.module.css";

export default async function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [route, brandId, t, flow, format, locale] = await Promise.all([
    params,
    getSelectedBrandId(),
    getTranslations("Products"),
    getTranslations("Workflow"),
    getFormatter(),
    getLocale(),
  ]);
  const id = z.uuid().safeParse(route.id);
  if (!id.success || !brandId) notFound();
  const [product, categories] = await withDatabase(
    async (db) =>
      [await getBrandProduct(db, brandId, id.data), await listProductCategories(db)] as const,
  );
  if (!product) notFound();
  const state = "status" in product.attributes ? product.attributes : undefined;
  const completed = state?.status === "completed" ? state : undefined;
  const analysis = completed?.analysis;
  const target = analysis?.target;
  const resolvedTarget = completed?.resolvedTarget;
  const targetOptions =
    analysis && target && productTargetNeedsConfirmation(analysis, resolvedTarget)
      ? [...new Set([target.description, ...(target.competingTargets ?? [])])]
      : undefined;
  const name = (state && productNameFromFilename(state.filename)) || product.sku;
  const { suggested: suggestedSlug, proposal } = analysis?.category ?? {};
  const suggested = categories.find(({ id, slug }) => id === product.suggestedCategoryId || slug === suggestedSlug);
  const confirmed = categories.find(({ id }) => id === product.categoryId);
  const review = productReview(product, categories);
  const step = targetOptions ? "target" : state?.status === "failed" ? "failed"
    : state?.status === "queued" ? "queued" : confirmed ? "ready" : "category";
  const storage = createStorage(brandId);
  let original: string;
  try {
    original = await storage.signedUrl(product.image.key);
  } finally {
    storage.close();
  }
  return (
    <main className={`${shell.main} ${styles.page}`} id="main-content" tabIndex={-1}>
      <ShellHeader
        title={t("detailTitle")}
        heading={
          <div className={styles.heading}>
            <Link href="/products" className={styles.back}>
              <ArrowLeft className={`${styles.icon} ${styles.backIcon}`} aria-hidden="true" />{" "}
              {t("back")}
            </Link>
            <h1 className={shell.title}>
              <bdi dir="ltr">{name}</bdi>
            </h1>
          </div>
        }
      />
      <RefreshProduct queued={state?.status === "queued"} />
      <WorkflowNotice title={flow(`product.${step}.title`)} detail={flow(`product.${step}.detail`)}
        warning={step === "failed" || step === "target"}
        action={step === "target" ? <a href="#product-target" className={workflowStyles.action}>
          {flow("product.target.action")}
        </a> : step === "failed" ? <RetryAnalysisButton brandId={brandId} productId={product.id} />
          : step === "ready" ? <Link href={`/batches/new?product=${product.id}`} className={workflowStyles.action}>
            {flow("batch.action")}
          </Link> : step === "category" && !categories.length && !review.proposal
            ? <Link href="/categories?new=1" className={workflowStyles.action}>{flow("product.createCategory")}</Link>
            : undefined} />
      {review.canCorrect && (categories.length > 0 || review.proposal) && <ProductCategoryEditor
        brandId={brandId} productId={product.id} current={confirmed?.slug} suggested={suggested?.slug}
        choices={categories.map((category) => ({ slug: category.slug, label: categoryLabel(category, locale) }))}
        proposal={review.proposal ? { draft: review.proposal, label: categoryLabel(review.proposal, locale) } : undefined} />}
      <div className={styles.detailGrid}>
        <div>
          <img className={styles.original} src={original} alt={t("sourcePhoto")} />
          <section className={styles.detailCard} aria-labelledby="product-analysis">
            <h2 id="product-analysis">{t("analysis")}</h2>
            {analysis ? (
              <>
                <div className={styles.analysisHeading}>
                  <h3>{t("target")}</h3>
                  <bdi dir="ltr" className={styles.mono}>
                    {format.number(analysis.target.confidence, { style: "percent" })}
                  </bdi>
                </div>
                <p>
                  <bdi>{analysis.target.description}</bdi>
                </p>
                {targetOptions && <p className={styles.warning}>{t("statuses.ambiguous")}</p>}
                {resolvedTarget && (
                  <p>
                    {t("targetConfirmed")} <bdi>{resolvedTarget}</bdi>
                  </p>
                )}
                <h3>{t("evidence")}</h3>
                <ul>
                  {analysis.target.evidence.map((item, index) => (
                    <li key={index}>
                      <bdi>{item}</bdi>
                    </li>
                  ))}
                </ul>
                {!!analysis.target.competingTargets?.length && (
                  <>
                    <h3>{t("competingTargets")}</h3>
                    <ul>
                      {analysis.target.competingTargets.map((item, index) => (
                        <li key={index}>
                          <bdi>{item}</bdi>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <div className={styles.analysisHeading}>
                  <h3>{t("suggestion")}</h3>
                  <bdi dir="ltr" className={styles.mono}>
                    {format.number(analysis.category.confidence, { style: "percent" })}
                  </bdi>
                </div>
                <p>
                  {suggested ? (
                    <bdi>{categoryLabel(suggested, locale)}</bdi>
                  ) : proposal && review.proposal ? (
                    <a href="#product-category">
                      {t("reviewCategory", { name: categoryLabel(proposal, locale) })}
                    </a>
                  ) : (
                    t(
                      analysis.category.suggested === "unsupported"
                        ? "statuses.unsupported"
                        : analysis.category.suggested === "uncertain"
                          ? "statuses.uncertain"
                          : "statuses.uncategorized",
                    )
                  )}
                </p>
                {analysis.incidental.length > 0 && (
                  <>
                    <h3>{t("incidental")}</h3>
                    <ul>
                      {analysis.incidental.map(({ kind, description }, index) => (
                        <li key={index}>
                          {t(`incidentalKinds.${kind}`)} <bdi>{description}</bdi>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {analysis.uncertainties.length > 0 && (
                  <>
                    <h3>{t("uncertainties")}</h3>
                    <ul>
                      {analysis.uncertainties.map((item, index) => (
                        <li key={index}>
                          <bdi>{item}</bdi>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <p>
                {t(
                  state?.status === "queued"
                    ? "statuses.queued"
                    : state?.status === "failed"
                      ? "statuses.failed"
                      : "noAnalysis",
                )}
              </p>
            )}
          </section>
        </div>
        <ProductEditor
          brandId={brandId}
          productId={product.id}
          initialSku={product.sku}
          initialNamesAndPrice={{ nameAr: product.nameAr, nameEn: product.nameEn, price: product.price }}
          initialAttributes={
            completed?.editedAttributes ?? (targetOptions ? undefined : analysis?.attributes)
          }
          targetOptions={targetOptions}
          category={confirmed ? categoryLabel(confirmed, locale) : undefined}
        />
      </div>
    </main>
  );
}
