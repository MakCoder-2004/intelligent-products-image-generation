import { providerIdSchema } from "@ipig/core";
import { getSpendDashboard, spendRangeSchema, type QualityTotals } from "@ipig/db/spend-queries";
import { Info } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { CSSProperties } from "react";
import { withDatabase } from "../../../brand/selection";
import shell from "../shell.module.css";
import { CreditsCapForm } from "./credits-cap-form";
import styles from "./spend.module.css";

const operations = [
  "generate-variant", "qc-variant", "extract-recipe", "analyze-product", "suggest-category",
  "canvas-ai-edit", "canvas-fidelity-qc",
] as const;
const providers = providerIdSchema.options;

export default async function SpendPage({ searchParams }: {
  searchParams: Promise<{ range?: string | string[] }>;
}) {
  const [{ range: rawRange }, t, labels, format] = await Promise.all([
    searchParams, getTranslations("Spend"), getTranslations("ProviderBadge.providers"), getFormatter(),
  ]);
  const range = spendRangeSchema.safeParse(rawRange).data ?? "14";
  const data = await withDatabase((db) => getSpendDashboard(db, range));
  const { openai, codex } = data.byProvider;
  function operationLabel(value: string) {
    const operation = operations.find((key) => key === value);
    return operation ? t(`operations.${operation}`) : <bdi>{value}</bdi>;
  }
  const approved = openai.approved + codex.approved;
  const totalCost = openai.cost + codex.cost;
  const { capMicros, spentMicros, reservedMicros } = data.budget;
  const committedMicros = spentMicros + reservedMicros;
  const money = (amount: number) => format.number(amount, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  const pct = (value: number, total: number) => total
    ? format.number(value / total, { style: "percent", maximumFractionDigits: 1 }) : t("noValue");
  const limit = capMicros !== null ? money(capMicros / 1_000_000) : t("noCap");
  const capInput = capMicros === null ? "" : (capMicros / 1_000_000).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  const maxImages = Math.max(2, ...data.days.map(({ openai, codex }) => openai + codex));
  const chartMax = Math.ceil(maxImages / 2) * 2;
  const totals = [
    { title: t("creditsSpent"), value: money(openai.cost),
      detail: capMicros === null ? t("noCap") : t("remaining", {
        remaining: money(Math.max(0, capMicros - committedMicros) / 1_000_000), limit,
      }) },
    { title: t("images"), value: format.number(openai.images + codex.images),
      detail: t("imageSplit", { credits: openai.images, codex: codex.images }) },
    { title: t("costPerApproval"), value: approved ? money(totalCost / approved) : t("noValue"), detail: t("includesQc") },
    { title: t("vision"), value: money(data.visionCost), detail: t("visionCalls", { count: data.visionCalls }) },
  ];
  const rates = (row: QualityTotals) => <>
    <td className={styles.number}><bdi>{format.number(row.images)}</bdi></td>
    <td className={styles.number}><bdi title={t("ratio", { count: row.passed, total: row.qc })}>{pct(row.passed, row.qc)}</bdi></td>
    <td className={styles.number}><bdi title={t("ratio", { count: row.approved, total: row.reviewed })}>{pct(row.approved, row.reviewed)}</bdi></td>
  </>;
  return (
    <div className={styles.workspace}>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <span className={styles.muted}>{t("scope")}</span>
            <h1 className={shell.title}>{t("title")}</h1>
          </div>
          <nav className={styles.ranges} aria-label={t("range")}>
            {spendRangeSchema.options.map((value) => (
              <Link key={value} href={`/spend?range=${value}`} aria-current={range === value ? "page" : undefined}>
                {t(`ranges.${value}`)}
              </Link>
            ))}
          </nav>
          <a className={styles.download} href={`/spend/csv?range=${range}`}>{t("csv")}</a>
        </header>
        <section className={styles.tiles} aria-label={t("totals")}>
          {totals.map(({ title, value, detail }) => <div key={title} className={styles.tile}>
            <span>{title}</span><strong><bdi>{value}</bdi></strong><span>{detail}</span>
          </div>)}
        </section>
        <section className={styles.chart} aria-label={t("imagesPerDay")}>
          <div className={styles.sectionHeader}>
            <h2>{t("imagesPerDay")}</h2>
            <div className={styles.legend}>{providers.map((provider) =>
              <span key={provider} data-provider={provider}>{labels(provider)}</span>)}</div>
          </div>
          {data.days.length ? <div className={styles.chartBody}>
            <div className={styles.axis} aria-hidden>{[chartMax, chartMax / 2, 0].map((value) => (
              <bdi key={value}>{format.number(value)}</bdi>
            ))}</div>
            <div className={styles.chartScroll}>
              <div className={styles.bars} style={{ "--days": data.days.length } as CSSProperties}>
                {data.days.map((row) => {
                  const date = new Date(`${row.date}T00:00:00Z`);
                  const tooltip = t("chartDetail", {
                    date: format.dateTime(date, { dateStyle: "medium", timeZone: "UTC" }),
                    credits: row.openai, codex: row.codex, spend: money(row.cost),
                  });
                  return <div key={row.date} className={styles.barDay}>
                    <div className={styles.bar} role="img" aria-label={tooltip} title={tooltip}>
                      {[...providers].reverse().map((provider) => row[provider] > 0 && <span
                        key={provider} data-provider={provider}
                        style={{ blockSize: `${row[provider] / chartMax * 100}%` }} />)}
                    </div>
                    <bdi aria-hidden>{format.dateTime(date, { day: "numeric", timeZone: "UTC" })}</bdi>
                  </div>;
                })}
              </div>
            </div>
          </div> : <p className={styles.muted}>{t("empty")}</p>}
        </section>
        <section className={styles.tableSection} aria-labelledby="spend-ledger">
          <div className={styles.sectionHeader}>
            <h2 id="spend-ledger">{t("ledger")}</h2><span className={styles.muted}>{t("latest")}</span>
          </div>
          <table>
            <thead><tr>
              <th scope="col">{t("time")}</th><th scope="col">{t("call")}</th><th scope="col">{t("item")}</th>
              <th scope="col">{t("provider")}</th><th scope="col" className={styles.number}>{t("cost")}</th>
            </tr></thead>
            <tbody>
              {data.ledger.map((row, index) => <tr key={index}>
                <td><bdi>{format.dateTime(row.at, { timeStyle: "medium", timeZone: "UTC" })}</bdi></td>
                <td>{operationLabel(row.operation)}</td>
                <td>
                  <bdi>{row.batch ?? row.batchId ?? t("noValue")}</bdi>
                  {row.sku && <> · <bdi>{row.sku}</bdi> {t("variant", { position: row.position ?? 0 })}</>}
                </td>
                <td><span className={styles.provider} data-provider={row.provider}>{labels(row.provider)}</span></td>
                <td className={styles.number}><bdi>{money(Number(row.cost))}</bdi></td>
              </tr>)}
              {!data.ledger.length && <tr><td colSpan={5}>{t("empty")}</td></tr>}
            </tbody>
          </table>
        </section>
        <section className={styles.tableSection} aria-labelledby="spend-quality">
          <div className={styles.sectionHeader}><h2 id="spend-quality">{t("quality")}</h2></div>
          <table>
            <thead><tr>
              <th scope="col">{t("provider")}</th><th scope="col" className={styles.number}>{t("cost")}</th>
              <th scope="col" className={styles.number}>{t("images")}</th>
              <th scope="col" className={styles.number}>{t("qcRate")}</th>
              <th scope="col" className={styles.number}>{t("approvalRate")}</th>
            </tr></thead>
            <tbody>{providers.map((provider) => <tr key={provider}>
              <th scope="row"><span className={styles.provider} data-provider={provider}>{labels(provider)}</span></th>
              <td className={styles.number}><bdi>{money(data.byProvider[provider].cost)}</bdi></td>
              {rates(data.byProvider[provider])}
            </tr>)}</tbody>
          </table>
          <table>
            <thead><tr>
              <th scope="col">{t("category")}</th><th scope="col" className={styles.number}>{t("images")}</th>
              <th scope="col" className={styles.number}>{t("qcRate")}</th>
              <th scope="col" className={styles.number}>{t("approvalRate")}</th>
            </tr></thead>
            <tbody>
              {data.byCategory.map(([id, row]) => <tr key={id ?? "uncategorized"}>
                <th scope="row"><bdi>{row.name ?? t("uncategorized")}</bdi></th>{rates(row)}
              </tr>)}
              {!data.byCategory.length && <tr><td colSpan={4}>{t("empty")}</td></tr>}
            </tbody>
          </table>
        </section>
      </main>
      <aside className={styles.budget} aria-labelledby="spend-budget">
        <h2 id="spend-budget">{t("caps")}</h2>
        <div className={styles.cap} data-provider="openai">
          <div className={styles.sectionHeader}><strong>{t("creditsCap")}</strong>
            <bdi>{money(spentMicros / 1_000_000)} / {limit}</bdi>
          </div>
          {capMicros !== null && <div className={styles.capMeter}>
            <progress value={Math.min(committedMicros, capMicros)}
              max={capMicros || 1} aria-label={t("capProgress")} />
            <span className={styles.hardLimit} role="img" aria-label={t("hardLimit", { limit })}
              title={t("hardLimit", { limit })} />
          </div>}
          <small>{t("allTimeCredits")}</small>
          <CreditsCapForm cap={capInput} />
        </div>
        <div className={styles.cap} data-provider="codex">
          <div className={styles.sectionHeader}><strong>{t("codexCap")}</strong>
            <bdi>{t("codexImages", { count: codex.images })}</bdi>
          </div>
          <small>{t("codexLimitUnavailable")}</small>
          <label className={styles.capField}>
            {t("codexDailyLimit")}
            <span className={styles.capInput}><input disabled placeholder={t("noValue")} /></span>
          </label>
        </div>
        <div className={styles.capNote}><Info aria-hidden />{t("fallback")}</div>
      </aside>
    </div>
  );
}
