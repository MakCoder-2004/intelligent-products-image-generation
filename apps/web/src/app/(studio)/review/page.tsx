import { listBrandBatchProgress, getBatchSpend } from "@ipig/db/batch-queries";
import { listBrandExports } from "@ipig/db/export-queries";
import { listProductCategories } from "@ipig/db/product-queries";
import { getReviewQueue } from "@ipig/db/review-queries";
import { createStorage } from "@ipig/db/storage";
import { listTemplates } from "@ipig/db/template-queries";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { CSSProperties } from "react";
import { z } from "zod";
import { getActiveBrands, getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import { ReviewGrid } from "./review-grid";
import styles from "./review.module.css";
import { parseReviewFilters, type ReviewItem, type ReviewSearch } from "./view-data";

const emptyQueue = { items: [], counts: { all: 0, pending: 0, approved: 0, rejected: 0 }, active: false };
const signedUrls = new Map<string, { expiresAt: number; url: Promise<string> }>();
const urlTtlSeconds = 900;
const renewBeforeMs = 60_000;
const maxSignedUrls = 2_048;

function signReviewImage(storage: ReturnType<typeof createStorage>, key: string) {
  const now = Date.now();
  // Object keys include the brand prefix and are unique to each upload.
  const existing = signedUrls.get(key);
  if (existing && existing.expiresAt - now > renewBeforeMs) return existing.url;
  signedUrls.delete(key);
  if (signedUrls.size >= maxSignedUrls) {
    const oldest = signedUrls.keys().next().value;
    if (oldest !== undefined) signedUrls.delete(oldest);
  }
  const url = storage.signedUrl(key, urlTtlSeconds).catch((error) => {
    if (signedUrls.get(key)?.url === url) signedUrls.delete(key);
    throw error;
  });
  signedUrls.set(key, { expiresAt: now + urlTtlSeconds * 1_000, url });
  return url;
}

export default async function ReviewPage({ searchParams }: { searchParams: Promise<ReviewSearch> }) {
  const [search, brandId, brands, t, format] = await Promise.all([
    searchParams, getSelectedBrandId(), getActiveBrands(), getTranslations("Review"), getFormatter(),
  ]);
  const filters = parseReviewFilters(search);
  const data = brandId ? await withDatabase((db) =>
    db.transaction(async (tx) => {
      const batches = await listBrandBatchProgress(tx, brandId);
      const batch = batches.find(({ id }) => id === filters.batch);
      const categories = await listProductCategories(tx);
      const queue = await getReviewQueue(tx, brandId, filters);
      const spend = batch ? (await getBatchSpend(tx, batch.id)).find(({ provider }) => provider === "openai") : undefined;
      const [latestExport] = await listBrandExports(tx, brandId, 1);
      const templates = filters.decision === "approved" ? await listTemplates(tx, brandId) : [];
      return { batches, batch, categories, queue, spend, latestExport, templates };
    }, { isolationLevel: "repeatable read", accessMode: "read only" }),
  ) : undefined;

  const queue = data?.queue ?? emptyQueue;
  let items: ReviewItem[] = [];
  if (brandId && queue.items.length) {
    const storage = createStorage(brandId);
    try {
      const sign = (key: string) => signReviewImage(storage, key);
      items = await Promise.all(queue.items.map(async ({ source, output, reference, ...item }) => {
        const [sourceThumb, resultThumb, resultUrl, sourceUrl, referenceUrl] = await Promise.all([
          sign(source.thumbnail.key), sign(output.thumbnail.key), sign(output.key), sign(source.key), sign(reference.key),
        ]);
        return {
          ...item, sourceThumb, resultThumb, resultUrl, sourceUrl, referenceUrl,
          canvasHref: `/canvas/open?${new URLSearchParams({
            from: "review", key: output.key, variantId: item.id, attemptId: item.attemptId,
          })}`,
        };
      }));
    } finally {
      storage.close();
    }
  }

  const batch = data?.batch;
  const spend = data?.spend;
  const brandName = brands.find(({ id }) => id === brandId)?.name;
  const title = batch?.name ?? t("title");
  const money = (micros: number) => format.number(micros / 1_000_000, {
    style: "currency", currency: "USD", maximumFractionDigits: 6,
  });
  const progress = batch?.total ? batch.settled / batch.total : 0;
  return (
    <ReviewGrid
      key={JSON.stringify([brandId, filters])}
      brandId={brandId}
      brandName={brandName}
      initialExportId={z.uuid().safeParse(search.export).data}
      latestExportId={data?.latestExport?.id}
      templates={data?.templates.map(({ id, name }) => ({ id, name })) ?? []}
      filters={filters}
      batches={data?.batches ?? []}
      categories={data?.categories ?? []}
      items={items}
      counts={queue.counts}
      active={queue.active}
      header={
        <ShellHeader title={title} heading={
          <div className={styles.heading}>
            <div className={styles.headingText}>
              {batch && <Link href={`/batches/${batch.id}`} className={styles.back}>
                {t("batchLink", { brand: brandName ?? "" })}
              </Link>}
              <h1 className={shell.title}><bdi>{title}</bdi></h1>
            </div>
            {batch && (
              <div className={styles.metric}>
                <span className={styles.ring} style={{
                  "--progress": `${progress * 100}%`,
                } as CSSProperties} aria-hidden />
                <span>
                  <strong>{t("progress", { settled: batch.settled, total: batch.total })}</strong>
                  <small>{t("rendering", { count: batch.running })}</small>
                </span>
              </div>
            )}
            {spend && (
              <div className={styles.metric}>
                <span>
                  <strong><bdi>{money(spend.batchMicros)}</bdi></strong>
                  <small>{spend.capMicros === null ? t("credits") : t("creditsCap", { cap: money(spend.capMicros) })}</small>
                </span>
                {spend.capMicros !== null && (
                  <progress className={styles.spendMeter} aria-label={t("credits")}
                    max={spend.capMicros || 1} value={Math.min(spend.batchMicros, spend.capMicros)} />
                )}
              </div>
            )}
          </div>
        } />
      }
    />
  );
}
