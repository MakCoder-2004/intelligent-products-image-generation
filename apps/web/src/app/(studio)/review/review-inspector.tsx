"use client";

import { regenerationOptionSchema, rejectionReasonSchema } from "@ipig/db/review-input";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import styles from "./review.module.css";
import { refusalKind, type ReviewItem } from "./view-data";

const previews = ["result", "source", "reference"] as const;

export function ReviewInspector({ item, index, total }: { item: ReviewItem; index: number; total: number }) {
  const t = useTranslations("Review");
  const provider = useTranslations("ProviderBadge");
  const format = useFormatter();
  const [preview, setPreview] = useState<(typeof previews)[number]>("result");
  const { sku, provenance, qc, history } = item;
  const money = (cost: number) => format.number(cost, {
    style: "currency", currency: "USD", maximumFractionDigits: 6,
  });
  const qcState = (status?: "passed" | "failed") => t(status === "passed" ? "passed" : status === "failed" ? "flagged" : "qcPending");
  const previewUrls = { result: item.resultUrl, source: item.sourceUrl, reference: item.referenceUrl };

  return (
    <aside className={styles.inspector} aria-label={t("inspector")}>
      <section className={styles.focusPanel}>
        <div className={styles.preview}>
          <img src={previewUrls[preview]} alt={t(`image.${preview}`, { sku })} />
          <div className={styles.previewOptions} role="group" aria-label={t("compare")}>
            {previews.map((view) => (
              <button type="button" key={view} aria-pressed={preview === view} onClick={() => setPreview(view)}>
                {t(view)}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.previewCaption}>
          <div>
            <h2><bdi>{sku}</bdi></h2>
            <p>{item.category} · <bdi>{item.referenceName}</bdi></p>
          </div>
          <small>{format.number(index + 1)}/{format.number(total)}</small>
        </div>
      </section>
      <section className={styles.provenance}>
        <h2>{t("provenance")}</h2>
        <dl>
          <div><dt>{t("provider")}</dt><dd data-provider={provenance.provider}>{provider(`providers.${provenance.provider}`)}</dd></div>
          <div><dt>{t("model")}</dt><dd><bdi>{provenance.model}</bdi></dd></div>
          <div><dt>{t("cost")}</dt><dd><bdi>{money(provenance.estimatedCostUsd)}</bdi></dd></div>
          <div><dt>{t("attempts")}</dt><dd>{format.number(provenance.attempts)}</dd></div>
        </dl>
        <div className={styles.quality}>
          <h3>{t("quality")}</h3>
          <span data-qc={qc?.status}>{qcState(qc?.status)}</span>
        </div>
        {qc?.score !== undefined && (
          <progress className={styles.qcMeter} aria-label={t("quality")} data-qc={qc.status} value={qc.score} max={100} />
        )}
        {!!qc?.reasons.length && <ul className={styles.reasons}>{qc.reasons.map((reason, i) => <li key={i} dir="auto">{reason}</li>)}</ul>}
        {qc?.status === "failed" && !qc.reasons.length && <p>{t("qcUnavailable")}</p>}
        {item.refusal && <p className={styles.refusal} role="status">{t("regenerationRefused", {
          reason: t(`refusals.${refusalKind(item.refusal)}`),
        })}</p>}
      </section>
      <details className={styles.history}>
        <summary>{t("history")}</summary>
        <ol>
          {history.map((attempt, position) => (
            <li key={attempt.id}>
              <strong>{t("attempt", { number: history.length - position })}</strong>
              <p>{provider(`providers.${attempt.provider}`)} · <bdi>{attempt.model}</bdi> · <bdi>{money(Number(attempt.estimatedCostUsd))}</bdi></p>
              <p>
                {attempt.error ? t("attemptFailed", { code: attempt.error }) : qcState(attempt.qc?.status)}
                {attempt.qc?.score !== undefined && <> · {format.number(attempt.qc.score)}</>}
              </p>
              {!!attempt.qc?.reasons.length && <ul className={styles.reasons}>{attempt.qc.reasons.map((reason, i) => <li key={i} dir="auto">{reason}</li>)}</ul>}
              {attempt.decisions.map(({ id, action, reason, note }) => {
                const choice = (action === "regenerate" ? regenerationOptionSchema : rejectionReasonSchema).safeParse(reason);
                return (
                  <p key={id}>
                    {t(`recorded.${action}`)}
                    {choice.success && <> · {t(`choices.${choice.data}`)}</>}
                    {note && <> · <bdi>{note}</bdi></>}
                  </p>
                );
              })}
            </li>
          ))}
        </ol>
      </details>
    </aside>
  );
}
