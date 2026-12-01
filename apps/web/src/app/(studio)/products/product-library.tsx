"use client";

import { productHighConfidence, type ProviderId } from "@ipig/core";
import { Check, Search } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { WorkflowNotice, workflowStyles } from "../../../components/workflow-notice";
import { bulkConfirmProducts, correctProductCategory, createSuggestedProductCategory } from "./actions";
import {
  categoryLabel,
  productReview,
  type ProductCategory,
  type ProductRow,
} from "./library-data";
import { ProductUploads } from "./product-uploads";
import { RefreshProduct } from "./refresh-product";
import { RetryAnalysisButton } from "./retry-analysis-button";
import styles from "./products.module.css";

const tabs = ["all", "needsCategory", "confirmed"] as const;
const statuses = [
  "suggested",
  "newCategory",
  "ambiguous",
  "unsupported",
  "uncertain",
  "queued",
  "failed",
  "uncategorized",
] as const;
type CategoryFilter = (typeof statuses)[number] | "anyStatus";
type Selection = { ids: string[] } | { highConfidence: true };

export function ProductLibrary({
  brandId,
  products,
  categories,
  header,
  defaultProvider,
  initialTab,
}: {
  brandId: string;
  products: ProductRow[];
  categories: ProductCategory[];
  header: ReactNode;
  defaultProvider: ProviderId;
  initialTab: "all" | "needsCategory";
}) {
  const t = useTranslations("Products");
  const flow = useTranslations("Workflow");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [tab, setTab] = useState<(typeof tabs)[number]>(initialTab);
  const [statusFilter, setStatusFilter] = useState<CategoryFilter>("anyStatus");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [pending, startTransition] = useTransition();
  const selectAll = useRef<HTMLInputElement>(null);

  const rows = products.map((product) => ({ product, ...productReview(product, categories) }));
  const confirmed = products.filter(({ categoryId }) => !!categoryId).length;
  const counts = { all: products.length, needsCategory: products.length - confirmed, confirmed };
  const queued = rows.some(({ suggestionStatus }) => suggestionStatus === "queued");
  const needsAction = rows.filter(({ product, suggestionStatus }) =>
    !product.categoryId && suggestionStatus !== "queued").length;
  const productStep = !products.length ? "upload" : needsAction ? "categories" : queued ? "analyzing" : "confirmed";
  const term = search.trim().toLocaleLowerCase(locale);
  const visible = rows.filter(
    ({ product, filename, status }) =>
      (tab === "all" || (status === "confirmed") === (tab === "confirmed")) &&
      (tab === "confirmed" || statusFilter === "anyStatus" || status === statusFilter) &&
      (product.sku.toLocaleLowerCase(locale).includes(term) ||
        filename.toLocaleLowerCase(locale).includes(term)),
  );
  const visibleIds = new Set(
    visible.filter(({ canConfirm }) => canConfirm).map(({ product }) => product.id),
  );
  const selectedVisible = selected.filter((id) => visibleIds.has(id));
  const allSelected = visibleIds.size > 0 && selectedVisible.length === visibleIds.size;
  const someSelected = selectedVisible.length > 0 && !allSelected;
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = someSelected;
  }, [someSelected]);

  const categoriesById = new Map(categories.map((category) => [category.id, category]));
  const nameFor = (id: string | null | undefined) => {
    const category = id ? categoriesById.get(id) : undefined;
    return category ? categoryLabel(category, locale) : undefined;
  };

  function confirm(selection: Selection) {
    setNotice(undefined);
    startTransition(async () => {
      try {
        const result = await bulkConfirmProducts({ brandId, selection });
        if (result.error) {
          setNotice({ text: t(result.error), error: true });
        } else {
          setSelected([]);
          setNotice({ text: t("confirmedCount", { count: result.count }) });
          router.refresh();
        }
      } catch {
        setNotice({ text: t("saveFailed"), error: true });
      }
    });
  }

  function correct(productId: string, slug: string, create = false) {
    setNotice(undefined);
    startTransition(async () => {
      try {
        const setCategory = create ? createSuggestedProductCategory : correctProductCategory;
        const result = await setCategory({ brandId, productId, slug });
        if (result.error) {
          setNotice({ text: t(result.error), error: true });
        } else {
          setSelected((ids) => ids.filter((id) => id !== productId));
          setNotice({ text: t(create ? "categoryCreated" : "categorySaved") });
          router.refresh();
        }
      } catch {
        setNotice({ text: t("saveFailed"), error: true });
      }
    });
  }

  function clearFilters() {
    setSearch("");
    setStatusFilter("anyStatus");
  }

  function reviewCategories() {
    setTab("needsCategory");
    clearFilters();
    document.getElementById("product-category-list")?.focus();
  }

  return (
    <>
      <RefreshProduct queued={queued} />
      <ProductUploads brandId={brandId} header={header} defaultProvider={defaultProvider} />
      <WorkflowNotice title={flow(`products.${productStep}.title`, { count: needsAction })}
        detail={flow(`products.${productStep}.detail`)}
        action={needsAction > 0 || confirmed > 0 ? <>
          {needsAction > 0 && <button type="button" className={workflowStyles.action} onClick={reviewCategories}>
            {flow("products.categories.action")}
          </button>}
          {confirmed > 0 && <Link href="/batches/new" className={workflowStyles.action}>{flow("batch.action")}</Link>}
        </> : undefined} />
      <div className={styles.toolbar}>
        <div className={styles.segments} role="group" aria-label={t("filter")}>
          {tabs.map((filter) => (
            <button
              key={filter}
              type="button"
              aria-pressed={tab === filter}
              onClick={() => setTab(filter)}
            >
              {t(`filters.${filter}`)} <bdi dir="ltr">{format.number(counts[filter])}</bdi>
            </button>
          ))}
        </div>
        <label className={styles.search}>
          <Search className={styles.icon} aria-hidden="true" />
          <span className={styles.srOnly}>{t("search")}</span>
          <input
            type="search"
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {tab !== "confirmed" && (
          <select
            className={styles.input}
            aria-label={t("filterStatus")}
            value={statusFilter}
            onChange={({ target }) => {
              const status = statuses.find((candidate) => candidate === target.value);
              setStatusFilter(status ?? "anyStatus");
            }}
          >
            <option value="anyStatus">{t("anyStatus")}</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {t(`statuses.${status}`)}
              </option>
            ))}
          </select>
        )}
        <div className={styles.bulk}>
          {selectedVisible.length > 0 && (
            <button
              className={styles.button}
              type="button"
              disabled={pending}
              onClick={() => confirm({ ids: selectedVisible })}
            >
              {t("confirmSelected", { count: selectedVisible.length })}
            </button>
          )}
          <button
            className={`${styles.button} ${styles.strong}`}
            type="button"
            disabled={
              pending ||
              !rows.some(
                ({ canConfirm, product }) =>
                  canConfirm && (product.categoryConfidence ?? 0) >= productHighConfidence,
              )
            }
            onClick={() => confirm({ highConfidence: true })}
          >
            {t("confirmHigh")}
          </button>
        </div>
      </div>
      {notice && (
        <p
          className={notice.error ? styles.error : styles.hint}
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
      <div id="product-category-list" className={styles.tableScroll} tabIndex={0} role="region" aria-label={t("title")}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <input
                  ref={selectAll}
                  type="checkbox"
                  aria-label={t("selectAll")}
                  checked={allSelected}
                  disabled={pending || visibleIds.size === 0}
                  onChange={({ target }) => setSelected(target.checked ? [...visibleIds] : [])}
                />
              </th>
              {(["product", "suggestion", "category", "attributes", "images"] as const).map(
                (column) => (
                  <th key={column} scope="col">
                    {t(column)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map(
              ({
                product,
                suggestionStatus,
                canConfirm,
                canCorrect,
                confidence,
                lowConfidence,
                attributes,
                name,
                targetNeedsConfirmation,
                suggestedId,
                proposal,
              }) => {
                const suggested = proposal ? categoryLabel(proposal, locale) : nameFor(suggestedId);
                const confirmedName = nameFor(product.categoryId);
                const detected = [
                  attributes?.metalColor,
                  attributes?.style,
                  attributes?.stones?.[0]?.color,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr
                    id={`product-${product.id}`} key={product.id}
                    data-review={targetNeedsConfirmation || (lowConfidence && !confirmedName)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={t("selectProduct", { sku: product.sku })}
                        checked={selected.includes(product.id) && canConfirm}
                        disabled={pending || !canConfirm}
                        onChange={({ target }) =>
                          setSelected((ids) =>
                            target.checked
                              ? [...ids, product.id]
                              : ids.filter((id) => id !== product.id),
                          )
                        }
                      />
                    </td>
                    <td>
                      <Link className={styles.productLink} href={`/products/${product.id}`}>
                        <img
                          className={styles.thumbnail}
                          src={product.thumbnail}
                          alt=""
                          loading="lazy"
                        />
                        <span>
                          <bdi dir="ltr">{name}</bdi>
                          <bdi dir="ltr" className={styles.sku}>
                            {product.sku}
                          </bdi>
                        </span>
                      </Link>
                    </td>
                    <td>
                      <div className={styles.suggestion} data-low={lowConfidence}>
                        <div className={styles.suggestionHeading}>
                          {suggested && <bdi>{suggested}</bdi>}
                          {confidence !== null && (
                            <bdi dir="ltr" className={styles.confidence}>
                              {format.number(confidence, { style: "percent" })}
                            </bdi>
                          )}
                        </div>
                        {confidence !== null && (
                          <progress
                            max={1}
                            value={confidence}
                            aria-label={t("categoryConfidence")}
                          />
                        )}
                      </div>
                      <span className={styles.hint}>{t(`statuses.${suggestionStatus}`)}</span>
                      {lowConfidence && (
                        <small className={styles.warning}>{t("lowConfidence")}</small>
                      )}
                    </td>
                    <td>
                      <div className={styles.categoryActions}>
                        {confirmedName && (
                          <span className={styles.confirmed}>
                            <Check className={styles.icon} aria-hidden="true" />
                            <bdi>{confirmedName}</bdi>
                          </span>
                        )}
                        {canConfirm && (
                          <button
                            className={`${styles.button} ${styles.primary} ${styles.compact}`}
                            type="button"
                            disabled={pending}
                            onClick={() => confirm({ ids: [product.id] })}
                          >
                            {t("confirm")}
                          </button>
                        )}
                        {proposal && (
                          <details className={styles.proposal}>
                            <summary>{t("reviewCategory", { name: categoryLabel(proposal, locale) })}</summary>
                            <ul>
                              {proposal.rules.map(({ shotType, bodyPlacement, props }) => (
                                <li key={shotType}>
                                  <bdi>{[shotType, bodyPlacement, ...props].filter(Boolean).join(" · ")}</bdi>
                                </li>
                              ))}
                            </ul>
                            <button className={`${styles.button} ${styles.primary}`} type="button" disabled={pending}
                              onClick={() => correct(product.id, proposal.slug, true)}>
                              {t("createAndAssign")}
                            </button>
                          </details>
                        )}
                        {canCorrect && categories.length > 0 && (
                          <select
                            className={`${styles.input} ${styles.compact}`}
                            aria-label={t("changeCategory", { sku: product.sku })}
                            value={categoriesById.get(product.categoryId ?? "")?.slug ?? ""}
                            disabled={pending}
                            onChange={({ target }) => correct(product.id, target.value)}
                          >
                            <option value="" disabled>
                              {t("change")}
                            </option>
                            {categories.map((category) => (
                              <option key={category.id} value={category.slug}>
                                {categoryLabel(category, locale)}
                              </option>
                            ))}
                          </select>
                        )}
                        {targetNeedsConfirmation && (
                          <Link href={`/products/${product.id}`}>{t("reviewTarget")}</Link>
                        )}
                        {suggestionStatus === "failed" && (
                          <RetryAnalysisButton brandId={brandId} productId={product.id} />
                        )}
                      </div>
                    </td>
                    <td>{detected ? <bdi>{detected}</bdi> : t("unknown")}</td>
                    <td>
                      <bdi dir="ltr" className={styles.mono}>
                        {format.number(1)}
                      </bdi>
                    </td>
                  </tr>
                );
              },
            )}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className={styles.empty}>
                  {t(products.length ? "noMatches" : "empty")}
                  {products.length > 0 && <button type="button" className={`${styles.button} ${styles.compact}`}
                    onClick={() => { setTab("all"); clearFilters(); }}>
                    {flow("clearFilters")}
                  </button>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className={styles.hint}>
        {t("showing", { count: visible.length, total: products.length })}
      </p>
    </>
  );
}
