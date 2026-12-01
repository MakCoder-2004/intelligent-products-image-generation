"use client";

import { distributeBatchReferences, variantCostByProvider, type ProviderId, type ReferenceFeedback, type VariantReason } from "@ipig/core";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { startTransition, useActionState, useState, useTransition, type ReactNode } from "react";
import { switchBrand } from "../../../../brand/switch-action";
import { WorkflowNotice, workflowStep, workflowStyles } from "../../../../components/workflow-notice";
import { FeedbackFlag } from "../../references/feedback-flag";
import shell from "../../shell.module.css";
import type { BatchFormState } from "../actions";
import styles from "../batches.module.css";
import type { BatchProviderOptions } from "../providers";
import { PlannerReasons } from "../reasons";

const providerIds = ["openai", "codex"] as const;
const counts = [1, 2, 3, 4, 5, 6];
type Product = {
  id: string;
  sku: string;
  category: string;
  analysis: "analyzed" | "manual";
  references: {
    id: string;
    shotType: string;
    name?: string | null;
    thumbnail?: string;
    reasons: VariantReason[];
    feedback?: ReferenceFeedback;
  }[];
};

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const heading = `batch-step-${number}`;
  return (
    <section className={styles.step} aria-labelledby={heading}>
      <span className={styles.number} aria-hidden="true">
        {number}
      </span>
      <h2 id={heading}>{title}</h2>
      <div className={styles.stepBody}>{children}</div>
    </section>
  );
}

function affordable(wanted: number, remaining: number | null, price: number) {
  if (remaining === null) return wanted;
  if (remaining <= 0) return 0;
  return price === 0 ? wanted : Math.min(wanted, Math.floor(remaining / price));
}

export function BatchForm({
  brandId,
  brands,
  categories,
  products,
  providers,
  defaultProvider,
  initialProduct,
  referenceCount,
  untaggedReferenceCount,
  available,
  ownerPresent,
  action,
}: {
  brandId: string;
  brands: { id: string; name: string }[];
  categories: { slug: string; nameAr: string }[];
  products: Product[];
  providers: BatchProviderOptions;
  defaultProvider: ProviderId;
  initialProduct?: string;
  referenceCount: number;
  untaggedReferenceCount: number;
  available: boolean;
  ownerPresent: boolean;
  action: (state: BatchFormState, data: FormData) => Promise<BatchFormState>;
}) {
  const t = useTranslations("Batches");
  const flow = useTranslations("Workflow");
  const brandMessages = useTranslations("BrandSelector");
  const format = useFormatter();
  const router = useRouter();
  const [state, submit, pending] = useActionState(action, {});
  const [refreshingMatches, startMatchRefresh] = useTransition();
  const [switchingBrand, startBrandSwitch] = useTransition();
  const [brandError, setBrandError] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>(() => initialProduct ? [initialProduct] : []);
  const [count, setCount] = useState(4);
  const initialProvider = providers[defaultProvider].enabled ? defaultProvider : (defaultProvider === "openai" ? "codex" : "openai");
  const [primary, setPrimary] = useState<ProviderId>(initialProvider);
  const [fallbackEnabled, setFallbackEnabled] = useState(true);
  const [vision, setVision] = useState<ProviderId>(initialProvider);
  const alternate = primary === "openai" ? "codex" : "openai";
  const fallback = fallbackEnabled && providers[alternate].enabled ? alternate : null;
  const categoryNames = new Map(categories.map(({ slug, nameAr }) => [slug, nameAr]));
  const visible = products.filter(
    (product) =>
      (!category || product.category === category) &&
      (!status || product.analysis === status) &&
      product.sku.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const picked = products.filter(({ id }) => selected.includes(id));
  const referencePlan = distributeBatchReferences(picked.map(({ references }) => references), count);
  const requested = picked.length * count;
  const planned = referencePlan.reduce((sum, references) => sum + references.length, 0);
  const remainingByProvider = {
    openai: providers.openai.remainingMicros,
    codex: providers.codex.remainingMicros,
  };
  const allocate = (provider: ProviderId, wanted: number) => {
    const costs = variantCostByProvider(
      provider,
      vision,
      providers[provider].imageMicros,
      providers[vision].qcMicros,
    );
    const count = costs.reduce(
      (count, [id, cost]) =>
        providers[id].enabled ? affordable(count, remainingByProvider[id], cost) : 0,
      wanted,
    );
    for (const [id, cost] of costs) {
      const remaining = remainingByProvider[id];
      if (remaining !== null) remainingByProvider[id] = remaining - count * cost;
    }
    return count;
  };
  const primaryCount = allocate(primary, planned);
  const fallbackCount = fallback ? allocate(fallback, planned - primaryCount) : 0;
  const qcCost = (primaryCount + fallbackCount) * providers[vision].qcMicros;
  const creditsCount = primary === "openai" ? primaryCount : fallbackCount;
  const codexCount = primary === "codex" ? primaryCount : fallbackCount;
  const creditsCost = creditsCount * providers.openai.imageMicros;
  const imageCost = creditsCost + codexCount * providers.codex.imageMicros;
  const remaining = providers.openai.remainingMicros;
  const creditsAfter = remainingByProvider.openai;
  const price = (micros: number | null) =>
    micros === null
      ? t("noCap")
      : format.number(micros / 1_000_000, { style: "currency", currency: "USD" });
  const invalid = (field: string) => state.errors?.includes(field) || undefined;
  const fieldError = (
    field:
      | "name"
      | "productIds"
      | "variantsPerProduct"
      | "primaryProvider"
      | "fallbackProvider"
      | "visionProvider",
  ) =>
    invalid(field) ? (
      <p role="alert" id={`error-${field}`} className={styles.error}>
        {t(`errors.${field}`)}
      </p>
    ) : null;

  function selectProduct(id: string, checked: boolean) {
    setSelected((previous) =>
      checked ? [...previous, id] : previous.filter((item) => item !== id),
    );
  }

  const next = !available ? workflowStep("providers", "/settings")
    : !products.length ? workflowStep("confirm", "/products?view=needsCategory")
    : !referenceCount ? workflowStep("references", "/references")
    : !picked.length ? workflowStep("select", "#batch-product-list")
    : !planned ? workflowStep("references", "/references")
    : !name.trim() ? workflowStep("name", "#batch-name")
    : primaryCount + fallbackCount === 0 ? workflowStep("budget", "/spend")
    : null;

  return (
    <form
      className={styles.setup}
      // A form action resets the form afterwards, which unchecks the controlled product boxes.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        <header className={styles.setupHeader}>
          <Link className={styles.back} href="/batches">
            <ArrowLeft aria-hidden="true" />
            {t("title")}
          </Link>
          <h1 className={shell.title}>{t("newBatch")}</h1>
        </header>

        <Step number={1} title={t("nameAndBrand")}>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor="batch-name">{t("name")}</label>
              <input
                id="batch-name"
                name="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={100}
                aria-invalid={invalid("name")}
                aria-describedby={invalid("name") ? "error-name" : undefined}
              />
              {fieldError("name")}
            </div>
            <label>
              {t("brand")}
              <select
                value={brandId}
                disabled={switchingBrand || pending}
                onChange={(event) => {
                  const id = event.currentTarget.value;
                  setBrandError(false);
                  startBrandSwitch(async () => {
                    try {
                      setBrandError(!(await switchBrand(id)));
                    } catch {
                      setBrandError(true);
                    }
                  });
                }}
              >
                {brands.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              {brandError && (
                <span role="alert" className={styles.error}>
                  {brandMessages("error")}
                </span>
              )}
            </label>
          </div>
        </Step>

        <Step number={2} title={t("productsAndReferences")}>
          <div className={styles.selectionSummary}>
            <div className={styles.filters} role="group" aria-label={t("category")}>
              <button type="button" aria-pressed={!category} onClick={() => setCategory("")}>
                {t("allCategories")}
              </button>
              {categories
                .filter(({ slug }) => products.some((product) => product.category === slug))
                .map(({ slug, nameAr }) => (
                  <button
                    key={slug}
                    type="button"
                    aria-pressed={category === slug}
                    onClick={() => setCategory(slug)}
                  >
                    {nameAr}{" "}
                    <bdi className={styles.mono}>
                      {format.number(
                        products.filter((product) => product.category === slug).length,
                      )}
                    </bdi>
                  </button>
                ))}
            </div>
            <div>
              <strong>{t("matchByCategory")}</strong>
              <p className={styles.hint}>{t("libraryCount", { count: referenceCount })}</p>
            </div>
          </div>
          <div className={styles.fields}>
            <label>
              {t("search")}
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <label>
              {t("statusFilter")}
              <select value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">{t("allConfirmed")}</option>
                <option value="analyzed">{t("analyzed")}</option>
                <option value="manual">{t("manual")}</option>
              </select>
            </label>
          </div>
          {picked.map(({ id }) => (
            <input key={id} type="hidden" name="productIds" value={id} />
          ))}
          <fieldset
            id="batch-product-list"
            tabIndex={-1}
            className={styles.productList}
            aria-invalid={invalid("productIds")}
            aria-describedby={invalid("productIds") ? "error-productIds" : undefined}
          >
            <legend>{t("selection", { count: picked.length })}</legend>
            {visible.map((product) => (
              <label key={product.id} className={styles.product}>
                <input
                  type="checkbox"
                  checked={selected.includes(product.id)}
                  onChange={(event) => selectProduct(product.id, event.target.checked)}
                />
                <bdi className={styles.mono}>{product.sku}</bdi>
                <span>{categoryNames.get(product.category)}</span>
              </label>
            ))}
            {!visible.length && <p className={styles.hint}>{products.length ? t("noProducts") : flow("batch.confirm.detail")}</p>}
            {products.length > 0 && !visible.length && <button type="button" className={workflowStyles.action}
              onClick={() => { setCategory(""); setSearch(""); setStatus(""); }}>{flow("clearFilters")}</button>}
          </fieldset>
          {fieldError("productIds")}
          {planned < requested && (
            <div className={styles.filters}>
              <button
                type="button"
                disabled={refreshingMatches || switchingBrand || pending}
                onClick={() => startMatchRefresh(() => router.refresh())}
              >
                {t(refreshingMatches ? "refreshingMatches" : "refreshMatches")}
              </button>
              {untaggedReferenceCount > 0 && (
                <Link
                  href="/references?category=untagged"
                  target="_blank"
                  rel="noreferrer"
                  prefetch={false}
                >
                  {t("reviewUntagged", { count: untaggedReferenceCount })}
                </Link>
              )}
            </div>
          )}
          {picked.map((product, index) => {
            const references = referencePlan[index];
            return (
              <details key={product.id} className={styles.preview} open>
                <summary>
                  <bdi className={styles.mono}>{product.sku}</bdi>{" "}
                  {t("previewCount", { planned: references.length, requested: count })}
                </summary>
                {references.length < count && (
                  <p className={styles.warning}>{t("limitedMatches")}</p>
                )}
                {!!references.length && (
                  <ol>
                    {references.map((reference, index) => (
                      <li key={reference.id}>
                        <div className={styles.referencePreview}>
                          {reference.thumbnail && <img src={reference.thumbnail} alt="" />}
                          <div>
                            <strong>
                              {reference.name ? (
                                <bdi>{reference.name}</bdi>
                              ) : (
                                t("reference", { count: index + 1 })
                              )}
                            </strong>
                            <PlannerReasons
                              reasons={reference.reasons}
                              category={categoryNames.get(product.category) ?? product.category}
                            />
                            <FeedbackFlag feedback={reference.feedback} />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </details>
            );
          })}
          {(state.error === "ineligible" || state.error === "noMatches") && (
            <div className={styles.filters}>
              <p className={styles.error} role="alert">{t(`errors.${state.error}`)}</p>
              <button type="button" disabled={refreshingMatches || switchingBrand || pending}
                onClick={() => startMatchRefresh(() => router.refresh())}>{flow("batch.refresh")}</button>
            </div>
          )}
        </Step>

        <Step number={3} title={t("variantCount")}>
          <div className={styles.variants}>
            <div className={styles.segments} role="radiogroup" aria-label={t("variantCount")}>
              {counts.map((value) => (
                <label key={value} className={styles.segment}>
                  <input
                    type="radio"
                    name="variantsPerProduct"
                    value={value}
                    checked={count === value}
                    onChange={() => setCount(value)}
                  />
                  <bdi dir="ltr">{format.number(value)}</bdi>
                </label>
              ))}
            </div>
            <p className={styles.hint}>{t("imageFormat")}</p>
          </div>
          {fieldError("variantsPerProduct")}
        </Step>

        <Step number={4} title={t("providers")}>
          <div
            className={`${styles.fields} ${styles.providerCards}`}
            role="radiogroup"
            aria-label={t("primaryProvider")}
          >
            {providerIds.map((id) => (
              <label key={id} className={styles.providerCard} data-provider={id}>
                <input
                  type="radio"
                  name="primaryProvider"
                  value={id}
                  checked={primary === id}
                  disabled={!providers[id].enabled}
                  onChange={() => setPrimary(id)}
                />
                <span className={styles.providerIcon} aria-hidden="true">
                  {t(`providerInitials.${id}`)}
                </span>
                <span className={styles.providerCopy}>
                  <strong>{t(`providerNames.${id}`)}</strong>
                  <span className={styles.hint}>
                    {t("providerEstimate", {
                      price: price(providers[id].imageMicros),
                      count: providers[id].concurrency,
                    })}
                  </span>
                </span>
                <span className={styles.dot} aria-hidden="true" />
              </label>
            ))}
          </div>
          {fieldError("primaryProvider")}
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor="batch-fallback">{t("fallbackProvider")}</label>
              <select
                id="batch-fallback"
                name="fallbackProvider"
                value={fallback ?? ""}
                onChange={(event) => setFallbackEnabled(!!event.target.value)}
                aria-invalid={invalid("fallbackProvider")}
                aria-describedby={
                  invalid("fallbackProvider") ? "error-fallbackProvider" : undefined
                }
              >
                {providers[alternate].enabled && (
                  <option value={alternate}>
                    {t("automatic", { provider: t(`providerNames.${alternate}`) })}
                  </option>
                )}
                <option value="">{t("none")}</option>
              </select>
              {fieldError("fallbackProvider")}
            </div>
            <div className={styles.field}>
              <label htmlFor="batch-vision">{t("visionProvider")}</label>
              <select
                id="batch-vision"
                name="visionProvider"
                value={vision}
                onChange={(event) => setVision(event.target.value === "codex" ? "codex" : "openai")}
                aria-invalid={invalid("visionProvider")}
                aria-describedby={invalid("visionProvider") ? "error-visionProvider" : undefined}
              >
                {providerIds.map((id) => (
                  <option key={id} disabled={!providers[id].enabled} value={id}>
                    {t(`providerNames.${id}`)}
                  </option>
                ))}
              </select>
              {fieldError("visionProvider")}
            </div>
            <label>
              {t("creditsCap")}
              <input
                className={styles.mono}
                dir="ltr"
                value={price(providers.openai.capMicros)}
                readOnly
              />
            </label>
          </div>
          {(!available || state.error === "providersUnavailable") && (
            <p className={styles.error} role="alert">
              {t("errors.providersUnavailable")}
            </p>
          )}
        </Step>
      </main>

      <aside className={styles.inspector} aria-label={t("estimate")} aria-live="polite">
        <h2>{t("estimate")}</h2>
        <div className={styles.estimateCount}>
          <bdi dir="ltr" className={styles.display}>
            {format.number(planned)}
          </bdi>
          <span className={styles.hint}>{t("estimateImages", { count: requested })}</span>
        </div>
        <div className={styles.bar} aria-hidden="true">
          <span data-provider="openai" style={{ flexGrow: creditsCount }} />
          <span data-provider="codex" style={{ flexGrow: codexCount }} />
          <span style={{ flexGrow: planned - creditsCount - codexCount }} />
        </div>
        <div className={styles.split}>
          <span data-provider="openai">{t("onCredits", { count: creditsCount })}</span>
          <span data-provider="codex">{t("onCodex", { count: codexCount })}</span>
        </div>
        <dl className={styles.costs}>
          {(
            [
              ["imageCost", imageCost],
              ["qcCost", qcCost],
              ["totalCost", imageCost + qcCost],
              ["remainingCredits", remaining],
              ["creditsAfter", creditsAfter],
            ] as const
          ).map(([label, cost]) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>
                <bdi dir={cost === null ? undefined : "ltr"}>{price(cost)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        {primaryCount < planned && (
          <p className={styles.warning}>
            <TriangleAlert aria-hidden="true" />
            {fallbackCount > 0
              ? t("fallbackEstimate", {
                  count: fallbackCount,
                  provider: t(`providerNames.${alternate}`),
                })
              : t("capWarning")}
          </p>
        )}
        {state.error === "startFailed" && (
          <p className={styles.error} role="alert">
            {t("errors.startFailed")}
          </p>
        )}
        {next && <WorkflowNotice title={flow(`batch.${next.key}.title`)} detail={flow(`batch.${next.key}.detail`)}
          warning={next.key === "providers" || next.key === "references" || next.key === "budget"}
          action={<><a href={next.href} className={workflowStyles.action}
            target={next.key === "references" || next.key === "providers" || next.key === "budget" ? "_blank" : undefined}
            rel="noreferrer">{flow(`batch.${next.key}.action`)}</a>
            {(next.key === "providers" || (next.key === "references" && !requested)) &&
              <button type="button" className={workflowStyles.action}
                disabled={refreshingMatches || switchingBrand || pending}
                onClick={() => startMatchRefresh(() => router.refresh())}>
                {flow("batch.refresh")}
              </button>}
          </>} />}
        {ownerPresent && <p className={styles.hint}>{t("ownerPresentHint")}</p>}
        <button
          className={styles.primary}
          type="submit"
          disabled={pending || switchingBrand || refreshingMatches || !available || !picked.length || !planned || !name.trim()}
        >
          {t(ownerPresent ? (pending ? "preparing" : "prepare") : (pending ? "starting" : "start"))}
        </button>
        <p className={`${styles.hint} ${styles.approval}`}>{t("approval")}</p>
      </aside>
    </form>
  );
}
