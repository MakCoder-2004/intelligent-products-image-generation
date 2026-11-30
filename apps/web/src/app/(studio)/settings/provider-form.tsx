"use client";

import type { ProviderId } from "@ipig/core";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Dropdown } from "../../../components/dropdown";
import { saveSettings } from "./actions";
import type { modelPreferences } from "./preferences";
import styles from "../studio-overview.module.css";

type ProviderModels = Awaited<ReturnType<typeof modelPreferences>>;

export function ProviderForm({
  primary,
  mode,
  models,
  creditsConfigured,
}: {
  primary: ProviderId;
  mode: "fake" | "real" | ProviderId;
  models: Record<ProviderId, ProviderModels>;
  creditsConfigured: boolean;
}) {
  const t = useTranslations("StudioSettings");
  const names = useTranslations("Batches.providerNames");
  const [result, action, pending] = useActionState(saveSettings, null);
  return (
    <form action={action} className={styles.stack}>
      <section className={styles.panel}>
        <h2>{t("routing")}</h2>
        <label className={styles.field}>
          <span>{t("primary")}</span>
          <Dropdown name="primary" defaultValue={primary}>
            <option value="codex">{names("codex")}</option>
            <option value="openai">{names("openai")}</option>
          </Dropdown>
        </label>
        <p className={styles.muted}>{t(`mode.${mode}`)}</p>
      </section>
      <div className={styles.grid}>
        {(["codex", "openai"] as const).map((id) => (
          <section className={styles.panel} key={id}>
            <h2>{names(id)}</h2>
            {id === "openai" && mode !== "fake" && !creditsConfigured && (
              <p className={styles.muted}>{t("creditsKeyNeeded")}</p>
            )}
            <label className={styles.field}>
              <span>{t("textModel")}</span>
              <Dropdown name={id + "-vision"} defaultValue={models[id].visionModel}>
                {models[id].textOptions.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </Dropdown>
            </label>
            <label className={styles.field}>
              <span>{t("imageModel")}</span>
              <Dropdown name={id + "-image"} defaultValue={models[id].imageModel}>
                {models[id].imageOptions.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </Dropdown>
            </label>
          </section>
        ))}
      </div>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={pending}>
          {pending ? t("saving") : t("save")}
        </button>
        {result && <p role={result.status === "saved" ? "status" : "alert"}>{t(result.status)}</p>}
      </div>
    </form>
  );
}
