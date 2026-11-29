import { envSchema, providerIdSchema } from "@ipig/core";
import { createDatabase, createDatabaseClient, type Database } from "@ipig/db";
import {
  createBoss,
  createJobQueues,
  devJobFormSchema,
  enqueueJob,
  jobNameSchema,
  listRecentDevJobs,
} from "@ipig/db/jobs";
import { getProviderBudget, setProviderBudgetCap, usdSchema } from "@ipig/db/ledger";
import { getFormatter, getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { RefreshJobs } from "./refresh-jobs";
import { SubmitButton } from "./submit-button";
import styles from "./page.module.css";

const route = "/dev/jobs";

function devDatabaseUrl() {
  if (process.env.NODE_ENV !== "development" || (process.env.PROVIDER_MODE ?? "fake") !== "fake") {
    notFound();
  }
  return envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
}

async function withDatabase<T>(databaseUrl: string, read: (db: Database) => Promise<T>) {
  const client = createDatabaseClient(databaseUrl);
  try {
    await client.connect();
    return await read(createDatabase(client));
  } finally {
    await client.end();
  }
}

async function enqueue(form: FormData) {
  "use server";

  const databaseUrl = devDatabaseUrl();
  const parsed = devJobFormSchema.safeParse({
    name: form.get("name"),
    provider: form.get("provider"),
  });
  if (!parsed.success) redirect(`${route}?error=job`);

  const boss = createBoss(databaseUrl, { consumer: false });
  try {
    await boss.start();
    await createJobQueues(boss);
    await enqueueJob(boss, parsed.data.name, { source: "dev", provider: parsed.data.provider });
  } catch (error) {
    console.error("Could not enqueue the dev job:", error);
    redirect(`${route}?error=enqueue`);
  } finally {
    await boss.stop();
  }
  revalidatePath(route);
  redirect(route);
}

async function saveCap(form: FormData) {
  "use server";

  const databaseUrl = devDatabaseUrl();
  const provider = providerIdSchema.safeParse(form.get("provider"));
  const raw = form.get("cap");
  const cap = usdSchema.nullable().safeParse(
    typeof raw === "string"
      ? raw
          .trim()
          .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
          .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
          .replace("٫", ".") || null
      : undefined,
  );
  if (!provider.success || !cap.success) redirect(`${route}?error=cap`);
  try {
    await withDatabase(databaseUrl, (db) => setProviderBudgetCap(db, provider.data, cap.data));
  } catch (error) {
    console.error("Could not save the dev provider cap:", error);
    redirect(`${route}?error=save`);
  }
  revalidatePath(route);
  redirect(`${route}?saved=cap`);
}

export default async function DevJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; saved?: string | string[] }>;
}) {
  const databaseUrl = devDatabaseUrl();
  const [t, format, params, { jobs, budgets }] = await Promise.all([
    getTranslations("DevJobs"),
    getFormatter(),
    searchParams,
    withDatabase(databaseUrl, async (db) => {
      const jobs = await listRecentDevJobs(db);
      const budgets = [];
      for (const provider of providerIdSchema.options) {
        budgets.push({ provider, ...(await getProviderBudget(db, provider)) });
      }
      return { jobs, budgets };
    }),
  ]);
  const money = (micros: number) =>
    format.number(micros / 1_000_000, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 6,
    });

  return (
    <main className={styles.page}>
      <RefreshJobs
        active={jobs.some(
          ({ state }) => state === "created" || state === "retry" || state === "active",
        )}
      />
      <section className={styles.panel} aria-labelledby="dev-jobs-title">
        <h1 id="dev-jobs-title">{t("title")}</h1>
        <form action={enqueue} className={styles.controls}>
          <label>
            {t("jobType")}
            <select name="name" defaultValue="generate-variant">
              {jobNameSchema.options.map((name) => (
                <option key={name} value={name}>
                  {t(`jobs.${name}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("provider")}
            <select name="provider">
              {providerIdSchema.options.map((provider) => (
                <option key={provider} value={provider}>
                  {t(`providers.${provider}`)}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton
            className={styles.primary}
            label={t("enqueue")}
            pendingLabel={t("enqueuing")}
          />
        </form>
        {(params.error === "job" || params.error === "enqueue") && (
          <p className={styles.danger} role="alert">
            {t("enqueueError")}
          </p>
        )}
      </section>

      <div className={styles.columns}>
        <section className={styles.panel} aria-labelledby="recent-dev-jobs">
          <h2 id="recent-dev-jobs">{t("recentJobs")}</h2>
          {jobs.length === 0 ? (
            <p className={styles.muted}>{t("empty")}</p>
          ) : (
            <div className={styles.tableScroll}>
              <table className={styles.table} aria-labelledby="recent-dev-jobs">
                <thead>
                  <tr>
                    <th scope="col">{t("jobType")}</th>
                    <th scope="col">{t("provider")}</th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <th scope="row">
                        {t(`jobs.${job.name}`)}
                        <bdi className={styles.jobId} dir="ltr" title={job.id}>
                          {job.id.slice(0, 8)}
                        </bdi>
                      </th>
                      <td>
                        <span className={styles.providerPill} data-provider={job.provider}>
                          {t(`providers.${job.provider}`)}
                        </span>
                      </td>
                      <td>
                        <span className={styles.status} data-state={job.state}>
                          {t(`states.${job.state}`)}
                        </span>
                        {job.errorKind === "BudgetCapReached" && (
                          <p className={styles.danger}>{t("capBlocked")}</p>
                        )}
                        {job.errorKind === "RateLimited" && (
                          <p className={styles.muted}>{t("rateLimited")}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="dev-job-caps">
          <h2 id="dev-job-caps">{t("caps")}</h2>
          {budgets.map((budget) => (
            <div className={styles.cap} key={budget.provider} data-provider={budget.provider}>
              <div className={styles.capHeading}>
                <h3>{t(`providers.${budget.provider}`)}</h3>
                <bdi className={styles.amount} dir="ltr">
                  {budget.capMicros === null
                    ? money(budget.spentMicros)
                    : t("spendOfCap", {
                        spend: money(budget.spentMicros),
                        cap: money(budget.capMicros),
                      })}
                </bdi>
              </div>
              {budget.capMicros !== null && (
                <progress
                  className={styles.progress}
                  aria-label={t("capUsed")}
                  value={
                    budget.capMicros === 0
                      ? 1
                      : Math.min(budget.capMicros, budget.spentMicros + budget.reservedMicros)
                  }
                  max={budget.capMicros || 1}
                />
              )}
              {budget.reservedMicros > 0 && (
                <p className={styles.muted}>
                  {t("reserved")}{" "}
                  <bdi className={styles.amount} dir="ltr">
                    {money(budget.reservedMicros)}
                  </bdi>
                </p>
              )}
              {budget.reached && <p className={styles.danger}>{t("capReached")}</p>}
              {budget.warning && (
                <p className={styles.warning}>
                  {t("warning", {
                    percent: format.number(budget.warningPercent / 100, { style: "percent" }),
                  })}
                </p>
              )}
              <form action={saveCap} className={`${styles.controls} ${styles.capControls}`}>
                <input type="hidden" name="provider" value={budget.provider} />
                <label className={styles.capLabel}>
                  <span>{t(budget.provider === "openai" ? "budgetCap" : "budgetCapUsd")}</span>
                  <span className={styles.capField} dir="ltr">
                    {budget.provider === "openai" && (
                      <span aria-hidden="true">{t("usdPrefix")}</span>
                    )}
                    <input
                      type="text"
                      name="cap"
                      inputMode="decimal"
                      pattern="[0-9٠-٩۰-۹]{1,6}([.٫][0-9٠-٩۰-۹]{1,6})?"
                      defaultValue={
                        budget.capMicros === null ? "" : String(budget.capMicros / 1_000_000)
                      }
                      key={budget.capMicros}
                      aria-label={budget.provider === "openai" ? t("budgetCapUsd") : undefined}
                      aria-describedby={`cap-help-${budget.provider}`}
                    />
                  </span>
                </label>
                <SubmitButton label={t("saveCap")} pendingLabel={t("savingCap")} />
              </form>
              <p className={styles.muted} id={`cap-help-${budget.provider}`}>
                {t("capHelp")}
              </p>
            </div>
          ))}
          {params.error === "cap" && (
            <p className={styles.danger} role="alert">
              {t("invalidCap")}
            </p>
          )}
          {params.error === "save" && (
            <p className={styles.danger} role="alert">
              {t("saveError")}
            </p>
          )}
          {params.saved === "cap" && <p role="status">{t("capSaved")}</p>}
        </section>
      </div>
    </main>
  );
}
