import { qcResultSchema } from "@ipig/core";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { getSelectedOutput, isBatchLive, type BatchRun, type RunVariant } from "./run-data";
import styles from "./batch-run.module.css";

const refusalReasonSchema = z.enum([
  "budget_cap",
  "cost_over_cap",
  "provider_unavailable",
  "provider_not_configured_for_route",
]);
const switchReasonSchema = z.enum(["QuotaExceeded", "BillingError", "budget_cap"]);

export async function RunSummary({ variants }: { variants: RunVariant[] }) {
  const [t, format] = await Promise.all([getTranslations("Batches"), getFormatter()]);
  const total = variants.length;
  const settled = variants.filter(
    ({ status }) => status !== "queued" && status !== "running",
  ).length;
  const percent = total ? Math.round((settled * 100) / total) : 0;
  const counts = { openai: 0, codex: 0 };
  let passed = 0;
  let firstTry = 0;
  let regenerated = 0;
  let failed = 0;
  let flagged = 0;
  for (const variant of variants) {
    const selected = getSelectedOutput(variant);
    if (selected) counts[selected.attempt.provider]++;
    if (selected?.qc?.status === "passed") {
      passed++;
      if (variant.history.length === 1) firstTry++;
    }
    if (variant.history.some(({ attempt }) => attempt.kind === "regeneration")) regenerated++;
    if (variant.status === "failed") failed++;
    if (variant.status === "review" && selected?.qc?.status === "failed") flagged++;
  }

  return (
    <section className={styles.metrics} aria-label={t("progress.title")}>
      <div className={styles.completion}>
        <svg viewBox="0 0 40 40" role="img" aria-label={t("progress.percentComplete", { percent })}>
          <circle cx="20" cy="20" r="16" className={styles.ringTrack} />
          {percent > 0 && (
            <circle
              cx="20"
              cy="20"
              r="16"
              pathLength="100"
              strokeDasharray={`${percent} 100`}
              className={styles.ringFill}
            />
          )}
          <text x="20" y="23.5" textAnchor="middle">
            {format.number(percent / 100, { style: "percent" })}
          </text>
        </svg>
        <span>
          <bdi className={styles.metricValue}>
            {format.number(settled)}/{format.number(total)}
          </bdi>
          <span>{t("progress.settled")}</span>
        </span>
      </div>
      <div className={styles.metric}>
        <span>{t("progress.passed")}</span>
        <bdi className={styles.metricValue}>{format.number(passed)}</bdi>
        <small>{t("progress.firstTry", { count: firstTry })}</small>
      </div>
      <div className={styles.metric}>
        <span>{t("progress.regenerated")}</span>
        <bdi className={styles.metricValue}>{format.number(regenerated)}</bdi>
      </div>
      <div className={styles.metric}>
        <span>{t("statuses.failed")}</span>
        <bdi className={styles.metricValue}>{format.number(failed)}</bdi>
        <small>{t("progress.flaggedCount", { count: flagged })}</small>
      </div>
      <div className={styles.metric}>
        <span>{t("progress.providerSplit")}</span>
        <div className={styles.splitBar} aria-hidden>
          {counts.openai > 0 && <span data-provider="openai" style={{ flexGrow: counts.openai }} />}
          {counts.codex > 0 && <span data-provider="codex" style={{ flexGrow: counts.codex }} />}
        </div>
        <div className={styles.providerCounts}>
          {(["openai", "codex"] as const).map((provider) => (
            <span key={provider} data-provider={provider}>
              <bdi>{format.number(counts[provider])}</bdi> {t(`providerBadges.${provider}`)}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

export async function RunSidebar({ run }: { run: BatchRun }) {
  const { events, variants, spend, qcErrors } = run;
  const [t, format] = await Promise.all([getTranslations("Batches"), getFormatter()]);
  const money = (micros: number) =>
    format.number(micros / 1_000_000, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 6,
    });
  const refusalReason = (code: string) => {
    const parsed = refusalReasonSchema.safeParse(code);
    return parsed.success ? t(`progress.refusalReasons.${parsed.data}`) : code;
  };
  const log = events.map(({ id, at, type, from, to, reason }) => {
    if (type === "provider_refused") {
      const [code, fallback] = reason.split(". ");
      const fallbackCode = fallback?.split(" ")[1];
      return {
        id,
        at,
        tone: "error",
        title: t("progress.providerRefused", { provider: t(`providerBadges.${from}`) }),
        message: fallbackCode
          ? t("progress.fallbackRefusal", {
              reason: refusalReason(code),
              provider: t(`providerBadges.${to}`),
              fallbackReason: refusalReason(fallbackCode),
            })
          : refusalReason(reason),
      };
    }
    const switchReason = switchReasonSchema.safeParse(reason);
    return {
      id,
      at,
      tone: "switch",
      title: t("progress.switchedTo", { provider: t(`providerBadges.${to}`) }),
      message: t("providerSwitch", {
        from: t(`providerNames.${from}`),
        to: t(`providerNames.${to}`),
        reason: switchReason.success ? t(`switchReasons.${switchReason.data}`) : reason,
      }),
    };
  });
  const qcErrorKeys = new Set(qcErrors.map(({ attemptId, kind }) => `${attemptId}:${kind}`));
  for (const { id, at, kind, provider, message } of qcErrors) {
    log.push({
      id,
      at,
      tone: "error",
      title: `${kind} · ${t(`providerBadges.${provider}`)} · ${t("qcResult")}`,
      message,
    });
  }
  for (const variant of variants) {
    for (const { attempt, qc } of variant.history) {
      if (attempt.errorCode) {
        log.push({
          id: attempt.id,
          at: attempt.updatedAt,
          tone: "error",
          title: `${attempt.errorCode} · ${t(`providerBadges.${attempt.provider}`)}`,
          message: attempt.errorMessage ?? t("progress.attemptError"),
        });
      }
      if (qc?.status === "failed") {
        const result = qcResultSchema.safeParse(qc.details);
        const errorCode =
          typeof qc.details.errorCode === "string" ? qc.details.errorCode : undefined;
        const errorMessage =
          typeof qc.details.errorMessage === "string" ? qc.details.errorMessage : undefined;
        if (errorCode && qcErrorKeys.has(`${attempt.id}:${errorCode}`)) continue;
        log.push({
          id: qc.id,
          at: qc.createdAt,
          tone: errorCode ? "error" : "qc",
          title: errorCode ?? `${t("progress.qcFailed")} · ${variant.sku}`,
          message:
            (result.success && result.data.reasons.join(" · ")) ||
            errorMessage ||
            t("qcUnavailable"),
        });
      }
    }
  }
  log.sort((a, b) => b.at.getTime() - a.at.getTime());
  return (
    <aside className={styles.sidebar}>
      <section aria-label={t("progress.eventLog")}>
        <div className={styles.sidebarHeading}>
          <h2>{t("progress.eventLog")}</h2>
          {isBatchLive(run) && <small>{t("progress.live")}</small>}
        </div>
        {log.length ? (
          <ol className={styles.log}>
            {log.map((entry) => (
              <li key={entry.id} data-tone={entry.tone}>
                <strong>
                  <bdi>{entry.title}</bdi>
                </strong>
                <span dir="auto">{entry.message}</span>
                <time dateTime={entry.at.toISOString()}>
                  <bdi>{format.dateTime(entry.at, { timeStyle: "medium" })}</bdi>
                </time>
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.muted}>{t("progress.noEvents")}</p>
        )}
      </section>
      <section className={styles.spend} aria-label={t("progress.spend")}>
        <h2>{t("progress.spend")}</h2>
        {spend.map(({ provider, batchMicros, spentMicros, reservedMicros, capMicros }) => (
          <div key={provider} data-provider={provider} className={styles.budget}>
            <h3>{t(`providerBadges.${provider}`)}</h3>
            {capMicros !== null && (
              <progress
                aria-label={t("progress.capUsage", { provider: t(`providerBadges.${provider}`) })}
                value={capMicros === 0 ? 1 : Math.min(spentMicros + reservedMicros, capMicros)}
                max={capMicros || 1}
              />
            )}
            <dl>
              <div>
                <dt>{t("progress.batchSpend")}</dt>
                <dd data-batch-spend={provider}>
                  <bdi dir="ltr">{money(batchMicros)}</bdi>
                </dd>
              </div>
              <div>
                <dt>{t("progress.overallSpend")}</dt>
                <dd>
                  <bdi dir="ltr">{money(spentMicros)}</bdi>
                </dd>
              </div>
              {reservedMicros > 0 && (
                <div>
                  <dt>{t("progress.reserved")}</dt>
                  <dd>
                    <bdi dir="ltr">{money(reservedMicros)}</bdi>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t("progress.cap")}</dt>
                <dd>{capMicros === null ? t("noCap") : <bdi dir="ltr">{money(capMicros)}</bdi>}</dd>
              </div>
            </dl>
          </div>
        ))}
      </section>
    </aside>
  );
}
