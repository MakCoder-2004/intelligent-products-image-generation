import { listBrandBatchProgress } from "@ipig/db/batch-queries";
import { getProviderBudget } from "@ipig/db/ledger";
import { getStudioOverview } from "@ipig/db";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { getSelectedBrandId, withDatabase } from "../../brand/selection";
import { effectiveStudioProvider } from "../../brand/studio-provider";
import { RefreshBatch } from "./batches/[id]/refresh-batch";
import { isBatchActive } from "./batches/[id]/run-data";
import { getBatchProviderOptions } from "./batches/providers";
import { ShellHeader } from "./shell-header";
import shell from "./shell.module.css";
import styles from "./studio-overview.module.css";

export default async function OverviewPage() {
  const [t, batchesText, format, brandId] = await Promise.all([
    getTranslations("StudioOverview"),
    getTranslations("Batches"),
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
        batches: (await listBrandBatchProgress(db, brandId)).reverse().slice(0, 5),
        credits: await getProviderBudget(db, "openai"),
        providers: await getBatchProviderOptions(db),
        primary: await effectiveStudioProvider(db),
      };
    }));
  const dollars = (micros: number) =>
    format.number(micros / 1_000_000, { style: "currency", currency: "USD" });

  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <ShellHeader
        title={t("title")}
        actions={
          <Link href={data ? "/batches/new" : "/brands?brand=new"} className={styles.primary}>
            {data ? batchesText("newBatch") : t("createBrand")}
          </Link>
        }
      />
      <div className={styles.content}>
        {!data ? (
          <section className={styles.panel}>
            <h2>{t("welcome")}</h2>
            <p className={styles.muted}>{t("start")}</p>
          </section>
        ) : (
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
                    {data.batches.map((batch) => (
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
                    <Link href="/review">{t("openReview")}</Link>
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
              <Link href="/products">{t("openProducts")}</Link>
              <Link href="/references">
                {t("openReferences", { count: data.library.references })}
              </Link>
              <Link href="/categories">{t("categories")}</Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
