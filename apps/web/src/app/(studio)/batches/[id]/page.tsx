import { getBatchDetails, getBatchQcErrors, getBatchSpend } from "@ipig/db/batch-queries";
import { hasOwnerBatchQueues } from "@ipig/db/jobs";
import { createStorage } from "@ipig/db/storage";
import { listBatchTemplateApplications, listTemplates } from "@ipig/db/template-queries";
import { ArrowLeft } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { ProviderBadge } from "../../../../components/provider-badge";
import { ShellHeader } from "../../shell-header";
import shell from "../../shell.module.css";
import { canOpenOwnerTerminal } from "../owner-terminal";
import { matchesProviderFilter, parseProviderFilter, providerFilters } from "../provider-filter";
import { batchGenerationMode } from "../providers";
import { BatchControls } from "./batch-controls";
import { BatchTemplateButton } from "./batch-template";
import styles from "./batch-run.module.css";
import { RefreshBatch } from "./refresh-batch";
import { getSelectedOutput, getVariantState, isBatchActive, isBatchLive, type RunVariant } from "./run-data";
import { RunSidebar, RunSummary } from "./run-panels";
import { VariantDetails } from "./variant-details";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ provider?: string | string[] }>;
};

export default async function BatchDetailsPage({ params, searchParams }: Props) {
  const [{ id }, search, brandId, t, format] = await Promise.all([
    params,
    searchParams,
    getSelectedBrandId(),
    getTranslations("Batches"),
    getFormatter(),
  ]);
  if (!brandId || !z.uuid().safeParse(id).success) notFound();
  const run = await withDatabase((db) =>
    db.transaction(
      async (tx) => {
        const details = await getBatchDetails(tx, brandId, id);
        if (!details) return;
        const spend = await getBatchSpend(tx, id);
        const qcErrors = await getBatchQcErrors(tx, id);
        const templates = await listTemplates(tx, brandId);
        const templateApplications = await listBatchTemplateApplications(tx, brandId, id);
        const ownerPresent = await hasOwnerBatchQueues(tx, id);
        return { ...details, spend, qcErrors, templates, templateApplications, ownerPresent };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
  if (!run) notFound();

  const { batch, variants } = run;
  const awaitingOwner = run.ownerPresent && batch.status === "paused";
  const canLaunch = awaitingOwner && batchGenerationMode() === "ownerPresent" && canOpenOwnerTerminal(await headers());
  const active = isBatchActive(batch.status);
  const path = `/batches/${batch.id}`;
  const filter = parseProviderFilter(search.provider);
  const review = await getTranslations("Review");
  const hasReviewImages = variants.some((variant) =>
    (variant.status === "review" || variant.status === "completed") && getSelectedOutput(variant)?.attempt.output,
  );
  const groups = new Map<string, RunVariant[]>();
  const keys = new Set<string>();
  for (const variant of variants) {
    const selected = getSelectedOutput(variant);
    if (!matchesProviderFilter(filter, selected?.attempt.provider)) continue;
    const row = groups.get(variant.productId) ?? [];
    row.push(variant);
    groups.set(variant.productId, row);
    if (variant.productThumbnailKey) keys.add(variant.productThumbnailKey);
    if (selected?.attempt.output) keys.add(selected.attempt.output.thumbnail.key);
  }

  const thumbnails = new Map<string, string>();
  if (keys.size) {
    const storage = createStorage(brandId);
    try {
      await Promise.all(
        [...keys].map(async (key) => {
          thumbnails.set(key, await storage.signedUrl(key));
        }),
      );
    } finally {
      storage.close();
    }
  }

  const positions = Array.from({ length: batch.variantsPerProduct }, (_, index) => index + 1);
  return (
    <div className={styles.workspace}>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        <RefreshBatch active={isBatchLive(run) || (run.ownerPresent && batch.status === "paused")} />
        <div className={styles.header}>
          <Link className={styles.back} href="/batches">
            <ArrowLeft className={styles.directional} aria-hidden /> {t("title")}
          </Link>
          <ShellHeader
            title={batch.name ?? t("title")}
            heading={
              <div className={styles.heading}>
                <h1 className={shell.title}>
                  <bdi>{batch.name ?? t("title")}</bdi>
                </h1>
                <span className={styles.runStatus} data-state={batch.status} role="status">
                  {active && <span className={styles.dot} aria-hidden />}
                  {t(awaitingOwner ? "progress.awaitingOwner" : `statuses.${batch.status}`)}
                </span>
              </div>
            }
            actions={
              <>
                <BatchControls id={id} status={batch.status} ownerPresent={run.ownerPresent} canLaunch={canLaunch} />
                <BatchTemplateButton key={filter} batchId={id} filter={filter} eligible={hasReviewImages}
                  choices={run.templates} applications={run.templateApplications} />
                {hasReviewImages && <Link className={shell.language} href={`/review?batch=${id}`}>
                  {review("batchAction")}
                </Link>}
              </>
            }
          />
        </div>
        {awaitingOwner && (
          <div className={styles.ownerCommand}>
            <p>{t(canLaunch ? "progress.ownerLaunchHint" : "progress.ownerCommand")}</p>
            <code dir="ltr">corepack pnpm batch:codex --batch {id}</code>
          </div>
        )}
        <RunSummary variants={variants} />
        <section aria-label={t("variants")} className={styles.variants}>
          <nav className={styles.filters} aria-label={t("progress.providerFilter")}>
            {providerFilters.map((provider) => (
              <Link
                key={provider}
                href={provider === "all" ? path : `${path}?provider=${provider}`}
                scroll={false}
                aria-current={provider === filter ? "true" : undefined}
              >
                {provider === "all" ? t("progress.allProviders") : t(`providerBadges.${provider}`)}
              </Link>
            ))}
          </nav>
          {groups.size ? (
            <div
              className={styles.matrix}
              style={{ "--variant-count": positions.length } as CSSProperties}
            >
              <div className={styles.columnHeadings} aria-hidden>
                <span>{t("progress.product")}</span>
                {positions.map((position) => (
                  <span key={position}>{t("progress.position", { position })}</span>
                ))}
              </div>
              {[...groups.entries()].map(([productId, row]) => {
                const { sku, categoryName, productThumbnailKey } = row[0];
                const src = thumbnails.get(productThumbnailKey ?? "");
                return (
                  <div key={productId} className={styles.productRow}>
                    <h2 className={styles.product}>
                      {src && <img src={src} alt="" loading="lazy" />}
                      <span>
                        <bdi>{sku}</bdi>
                        {categoryName && <small>{categoryName}</small>}
                      </span>
                    </h2>
                    {positions.map((position) => {
                      const variant = row.find((item) => item.position === position);
                      if (!variant) return <span key={position} className={styles.emptySlot} />;
                      const state = getVariantState(variant);
                      const selected = getSelectedOutput(variant);
                      const output = selected?.attempt.output;
                      const src = output && thumbnails.get(output.thumbnail.key);
                      const qc = selected?.qc;
                      return (
                        <article
                          key={position}
                          className={styles.slot}
                          data-state={state}
                          data-provider={selected?.attempt.provider}
                          aria-label={t("progress.position", { position })}
                        >
                          <div className={styles.slotSummary}>
                            {src && (
                              <img
                                src={src}
                                alt={t("progress.outputAlt", { sku, position })}
                                loading="lazy"
                              />
                            )}
                            <div className={styles.slotText}>
                              <span className={styles.slotPosition}>
                                {t("progress.position", { position })}
                              </span>
                              <strong className={styles.slotStatus}>
                                <span className={styles.dot} aria-hidden />
                                {t(`progress.states.${state}`)}
                              </strong>
                              {selected && (
                                <ProviderBadge
                                  provenance={{
                                    provider: selected.attempt.provider,
                                    model: selected.attempt.model,
                                    estimatedCostUsd: Number(selected.attempt.estimatedCostUsd),
                                    attempts: variant.history.length,
                                    qc: qc
                                      ? { status: qc.status, score: qc.score ?? undefined }
                                      : undefined,
                                  }}
                                />
                              )}
                              {selected && (
                                <bdi dir="ltr" className={styles.smallMoney}>
                                  {format.number(Number(selected.attempt.estimatedCostUsd), {
                                    style: "currency",
                                    currency: "USD",
                                    maximumFractionDigits: 6,
                                  })}
                                </bdi>
                              )}
                            </div>
                          </div>
                          <details className={styles.details}>
                            <summary>{t("progress.details")}</summary>
                            <VariantDetails variant={variant} />
                          </details>
                        </article>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className={shell.emptyState}>{t("progress.noMatchingVariants")}</p>
          )}
        </section>
      </main>
      <RunSidebar run={run} />
    </div>
  );
}
