import { qcResultSchema, type QcResult } from "@ipig/core";
import { getBatchDetails } from "@ipig/db/batch-queries";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { ShellHeader } from "../../shell-header";
import shell from "../../shell.module.css";
import styles from "../batches.module.css";
import { PlannerReasons } from "../reasons";
import { RefreshBatch } from "./refresh-batch";

type QcCheck = keyof QcResult["fidelity"] | keyof QcResult["scene"];

export default async function BatchDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, brandId, t, format] = await Promise.all([
    params,
    getSelectedBrandId(),
    getTranslations("Batches"),
    getFormatter(),
  ]);
  if (!brandId || !z.uuid().safeParse(id).success) notFound();
  const details = await withDatabase((db) => getBatchDetails(db, brandId, id));
  if (!details) notFound();
  const { batch, events, variants } = details;
  const name = batch.name ?? t("title");
  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <RefreshBatch active={batch.status === "queued" || batch.status === "running"} />
      <div className={styles.setupHeader}>
        <Link className={styles.back} href="/batches">
          {t("title")}
        </Link>
        <ShellHeader title={name} />
        <p className={styles.hint} role="status">
          {t(`statuses.${batch.status}`)}
        </p>
      </div>
      {!!events.length && (
        <section aria-label={t("providerEvents")} className={styles.events}>
          {events.map((event) => (
            <p key={event.id} className={styles.warning}>
              {t("providerSwitch", {
                from: t(`providerNames.${event.from}`),
                to: t(`providerNames.${event.to}`),
                reason: t(`switchReasons.${event.reason}`),
              })}
              <time dateTime={event.at.toISOString()}>
                {format.dateTime(event.at, { timeStyle: "short" })}
              </time>
            </p>
          ))}
        </section>
      )}
      <section className={styles.variantList} aria-label={t("variants")}>
        {variants.map((variant) => {
          const selected = variant.history.find(
            ({ attempt }) => attempt.id === variant.selectedAttemptId,
          );
          const flagged = variant.status === "review" && selected?.qc?.status === "failed";
          return (
            <details key={variant.id} className={styles.variant}>
              <summary>
                <bdi className={styles.mono}>
                  {variant.sku} · {format.number(variant.position)}
                </bdi>
                <span>{t(`statuses.${variant.status}`)}</span>
                {selected && (
                  <span className={styles.badge} data-provider={selected.attempt.provider}>
                    {t(`providerBadges.${selected.attempt.provider}`)}
                  </span>
                )}
                {flagged && <span className={styles.flag}>{t("flagged")}</span>}
              </summary>
              <div className={styles.variantDetails}>
                <h2>{t("plannerReasons")}</h2>
                <PlannerReasons
                  reasons={variant.plannerReasons}
                  category={variant.categoryName ?? ""}
                />
                <h2>{t("prompt")}</h2>
                <pre dir="ltr" className={styles.prompt}>
                  {variant.promptSnapshot}
                </pre>
                <h2>{t("attemptHistory")}</h2>
                {!variant.history.length && <p className={styles.hint}>{t("noAttempts")}</p>}
                <ol>
                  {variant.history.map(({ attempt, qc }) => {
                    const result = qcResultSchema.safeParse(qc?.details);
                    return (
                      <li key={attempt.id} className={styles.attempt}>
                        <div className={styles.attemptSummary}>
                          <strong>{t(`attemptKinds.${attempt.kind}`)}</strong>
                          <span className={styles.badge} data-provider={attempt.provider}>
                            {t(`providerBadges.${attempt.provider}`)}
                          </span>
                          <bdi className={styles.mono}>{attempt.model}</bdi>
                          <bdi dir="ltr" className={styles.mono}>
                            {format.number(Number(attempt.estimatedCostUsd), {
                              style: "currency",
                              currency: "USD",
                            })}
                          </bdi>
                          {attempt.durationMs !== null && (
                            <span>{t("duration", { count: attempt.durationMs })}</span>
                          )}
                          {attempt.errorCode && (
                            <bdi className={styles.error}>{attempt.errorCode}</bdi>
                          )}
                        </div>
                        {qc && (
                          <div className={styles.qc}>
                            <h3>
                              {t("qcResult")} · {t(`qcStatuses.${qc.status}`)}
                            </h3>
                            {result.success ? (
                              <>
                                {!!result.data.reasons.length && (
                                  <ul>
                                    {result.data.reasons.map((reason, index) => (
                                      <li key={index} dir="auto">
                                        {reason}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {(["fidelity", "scene"] as const).map((group) => (
                                  <div key={group}>
                                    <h4>{t(group)}</h4>
                                    <dl className={styles.checks}>
                                      {Object.entries(result.data[group]).map(
                                        ([check, { status, reason }]) => (
                                          <div key={check}>
                                            <dt>
                                    {t(`checks.${check as QcCheck}`)} · {t(`qcChecks.${status}`)}
                                            </dt>
                                            <dd dir="auto">{reason}</dd>
                                          </div>
                                        ),
                                      )}
                                    </dl>
                                  </div>
                                ))}
                              </>
                            ) : (
                              <p>
                                {t("qcUnavailable")}
                                {typeof qc.details.errorCode === "string" && (
                                  <>
                                    {" "}
                                    <bdi>{qc.details.errorCode}</bdi>
                                  </>
                                )}
                              </p>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            </details>
          );
        })}
      </section>
    </main>
  );
}
