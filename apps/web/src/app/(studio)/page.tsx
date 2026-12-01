import { listBrandBatchProgress } from "@ipig/db/batch-queries";
import { getProviderBudget } from "@ipig/db/ledger";
import { getStudioOverview } from "@ipig/db";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { getSelectedBrandId, withDatabase } from "../../brand/selection";
import { effectiveStudioProvider } from "../../brand/studio-provider";
import { WorkflowNotice, workflowStep, workflowStyles } from "../../components/workflow-notice";
import { RefreshBatch } from "./batches/[id]/refresh-batch";
import { isBatchActive } from "./batches/[id]/run-data";
import { getBatchProviderOptions } from "./batches/providers";
import { ShellHeader } from "./shell-header";
import shell from "./shell.module.css";
import styles from "./studio-overview.module.css";

export default async function OverviewPage() {
  const [t, batchesText, flow, format, brandId] = await Promise.all([
    getTranslations("StudioOverview"),
    getTranslations("Batches"),
    getTranslations("Workflow"),
    getFormatter(),
    getSelectedBrandId(),
  ]);
  const data =
    brandId &&
    (await withDatabase(async (db) => {
      const weekAgo = new Date();
      weekAgo.setUTCDate(weekAgo.getUTCDate() - 7);
      return {
        ...(await getStudioOverview(db, brandId, weekAgo)),
        batches: (await listBrandBatchProgress(db, brandId)).reverse(),
        credits: await getProviderBudget(db, "openai"),
        providers: await getBatchProviderOptions(db),
        primary: await effectiveStudioProvider(db),
      };
    }));
  const dollars = (micros: number) =>
    format.number(micros / 1_000_000, { style: "currency", currency: "USD" });
  const unfinished = data && data.batches.find(({ status }) => status === "paused" || isBatchActive(status));
  const next = !data ? workflowStep("brand", "/brands?brand=new")
    : data.reviews.pending ? workflowStep("review", "/review")
    : unfinished ? workflowStep(unfinished.status === "paused" ? "paused" : "running", `/batches/${unfinished.id}`)
    : data.reviews.approvedTotal ? workflowStep("approved", "/review?decision=approved")
    : !data.inventory.products ? workflowStep("upload", "/products")
    : data.inventory.needsCategory === data.inventory.products ? workflowStep("categories", "/products?view=needsCategory")
    : !data.library.references ? workflowStep("references", "/references")
    : !data.providers.openai.enabled && !data.providers.codex.enabled ? workflowStep("providers", "/settings")
    : workflowStep("batch", "/batches/new");

  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <ShellHeader
        title={t("title")}
        actions={data && next.key !== "batch" && data.inventory.products > data.inventory.needsCategory &&
          data.library.references > 0 && (data.providers.openai.enabled || data.providers.codex.enabled) &&
          <Link href="/batches/new" className={styles.primary}>{batchesText("newBatch")}</Link>}
      />
      <div className={styles.content}>
        <WorkflowNotice title={flow(`overview.${next.key}.title`)}
          detail={flow(`overview.${next.key}.detail`)}
          action={<Link href={next.href} className={workflowStyles.action}>{flow(`overview.${next.key}.action`)}</Link>} />
        {data && (
          <>
            <RefreshBatch
              active={data.batches.some(
                ({ status, running }) => isBatchActive(status) || running > 0,
              )}
            />
            <div className={styles.metrics}>
              <Link className={styles.metric} href="/products">
                <span>{t("products")}</span>
                <bdi>{format.number(data.inventory.products)}</bdi>
                <small>{t("needsCategory", { count: data.inventory.needsCategory })}</small>
              </Link>
              <Link className={styles.metric} href="/review">
                <span>{t("waiting")}</span>
                <bdi>{format.number(data.reviews.pending)}</bdi>
                <small>{t("acrossBatches", { count: data.reviews.batches })}</small>
              </Link>
              <Link className={styles.metric} href="/review?decision=approved">
                <span>{t("approved")}</span>
                <bdi>{format.number(data.reviews.approved)}</bdi>
              </Link>
              <Link className={styles.metric} data-credit href="/spend">
                <span>{t("spent")}</span>
                <bdi>{dollars(data.credits.spentMicros)}</bdi>
                {data.credits.capMicros !== null && (
                  <small>{t("cap", { cap: dollars(data.credits.capMicros) })}</small>
                )}
              </Link>
            </div>
            <div className={styles.dashboard}>
              <section className={styles.panel}>
                <div className={styles.heading}>
                  <h2>{t("recentBatches")}</h2>
                  <Link href="/batches">{t("allBatches")}</Link>
                </div>
                {data.batches.length ? (
                  <ul className={styles.rows}>
                    {data.batches.slice(0, 5).map((batch) => (
                      <li key={batch.id}>
                        <Link href={`/batches/${batch.id}`}>
                          <bdi>{batch.name || batchesText("title")}</bdi>
                          <span>{batchesText(`statuses.${batch.status}`)}</span>
                          <small>
                            {batchesText("progress.completedCount", {
                              settled: format.number(batch.settled),
                              total: format.number(batch.total),
                            })}
                          </small>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.muted}>{t("noBatches")}</p>
                )}
              </section>
              <div className={styles.stack}>
                <section className={styles.panel}>
                  <div className={styles.heading}>
                    <h2>{t("review")}</h2>
                    {next.key !== "review" && <Link href="/review">{t("openReview")}</Link>}
                  </div>
                  <p className={styles.muted}>{t("queue", { count: data.reviews.pending })}</p>
                </section>
                <section className={styles.panel}>
                  <div className={styles.heading}>
                    <h2>{t("providers")}</h2>
                    <Link href="/settings">{t("manage")}</Link>
                  </div>
                  <ul className={styles.providers}>
                    {(["codex", "openai"] as const).map((provider) => (
                      <li key={provider} data-provider={provider}>
                        <span>{batchesText(`providerNames.${provider}`)}</span>
                        <small>
                          {t(
                            !data.providers[provider].enabled
                              ? "disabled"
                              : data.primary === provider
                                ? "primary"
                                : "available",
                          )}
                        </small>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
            <div className={styles.actions}>
              {next.key !== "upload" && <Link href="/products">{t("openProducts")}</Link>}
              {next.key !== "references" && <Link href="/references">
                {t("openReferences", { count: data.library.references })}
              </Link>}
              <Link href="/categories">{t("categories")}</Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
