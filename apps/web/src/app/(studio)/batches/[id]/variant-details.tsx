import { qcResultSchema, type QcResult } from "@ipig/core";
import { getFormatter, getTranslations } from "next-intl/server";
import styles from "../batches.module.css";
import { PlannerReasons } from "../reasons";
import { failedQcLabel, type RunVariant } from "./run-data";

type QcCheck = keyof QcResult["fidelity"] | keyof QcResult["scene"];

export async function VariantDetails({ variant }: { variant: RunVariant }) {
  const [t, format] = await Promise.all([getTranslations("Batches"), getFormatter()]);
  return (
    <div className={styles.variantDetails}>
      <h2>{t("plannerReasons")}</h2>
      <PlannerReasons reasons={variant.plannerReasons} category={variant.categoryName ?? ""} />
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
                    maximumFractionDigits: 6,
                  })}
                </bdi>
                {attempt.durationMs !== null && (
                  <span>{t("duration", { count: attempt.durationMs })}</span>
                )}
              </div>
              {attempt.errorCode && (
                <p className={styles.error}>
                  <bdi>{attempt.errorCode}</bdi> ·{" "}
                  <bdi>{attempt.errorMessage ?? t("progress.attemptError")}</bdi>
                </p>
              )}
              {qc && (
                <div className={styles.qc}>
                  <h3>
                    {t("qcResult")} · {t(`qcStatuses.${qc.status === "failed"
                      ? failedQcLabel(result.data) : qc.status}`)}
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
  );
}
