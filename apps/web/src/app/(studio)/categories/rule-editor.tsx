"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";
import styles from "../../../brand/studio-settings.module.css";
import page from "./categories.module.css";
import { saveCategoryRules } from "./actions";

type Rule = {
  id: string;
  shotType: string;
  bodyPlacement: string | null;
  props: string[];
  enabled: boolean;
};

export function RuleEditor({ id, slug, rules }: { id: string; slug: string; rules: Rule[] }) {
  const t = useTranslations("CategoryRules");
  const nextId = useRef(0);
  const initialRows = rules.map((rule) => ({ ...rule, propsText: rule.props.join(", ") }));
  const rulesVersion = rules.map((rule) => rule.id).join(",");
  const [storedVersion, setStoredVersion] = useState(rulesVersion);
  const [rows, setRows] = useState(initialRows);
  if (storedVersion !== rulesVersion) {
    setStoredVersion(rulesVersion);
    setRows(initialRows);
  }
  const [state, action, pending] = useActionState(saveCategoryRules.bind(null, id, slug), "idle");

  function update(index: number, value: Partial<(typeof rows)[number]>) {
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...row, ...value } : row)),
    );
  }

  function addRow() {
    const newRow = {
      id: `new-${nextId.current++}`,
      shotType: "",
      bodyPlacement: "",
      props: [],
      propsText: "",
      enabled: true,
    };
    setRows((current) => [...current, newRow]);
  }

  return (
    <>
      <form
        id="category-rules-reset"
        action={action}
        onSubmit={(event) => {
          if (pending || !window.confirm(t("confirmReset"))) event.preventDefault();
        }}
      >
        <input type="hidden" name="intent" value="reset" />
      </form>
      <form
        id="category-rules"
        className={styles.fields}
        action={action}
        onSubmit={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        {pending && (
          <p className={styles.status} role="status">
            {t("saving")}
          </p>
        )}
        {state !== "idle" && !pending && (
          <p
            className={state === "saved" || state === "reset" ? styles.feedback : styles.error}
            role={state === "saved" || state === "reset" ? "status" : "alert"}
          >
            {t(state === "failed" ? "saveFailed" : state)}
          </p>
        )}
        <section className={page.rules} aria-labelledby="shot-types">
          <div className={`${styles.cardHeading} ${page.rulesHeading}`}>
            <h2 className={styles.sectionTitle} id="shot-types">
              {t("shotTypes")}
            </h2>
            <span className={styles.hint}>{t("plannerHint")}</span>
          </div>
          {rows.map((row, index) => (
            <div key={row.id} className={page.rule}>
              <label className={page.toggle}>
                <input
                  type="checkbox"
                  role="switch"
                  name="enabled"
                  value={index}
                  checked={row.enabled}
                  aria-label={t("enable", { shot: row.shotType || t("shotType") })}
                  onChange={(event) => update(index, { enabled: event.currentTarget.checked })}
                />
                <span aria-hidden="true" />
              </label>
              <div className={styles.field}>
                <label className={styles.field}>
                  <span>{t("shotType")}</span>
                  <input
                    className={styles.input}
                    name="shotType"
                    required
                    maxLength={120}
                    value={row.shotType}
                    dir="auto"
                    onChange={(event) => update(index, { shotType: event.currentTarget.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span>{t("placement")}</span>
                  <input
                    className={styles.input}
                    name="placement"
                    maxLength={120}
                    value={row.bodyPlacement ?? ""}
                    dir="auto"
                    onChange={(event) =>
                      update(index, { bodyPlacement: event.currentTarget.value })
                    }
                  />
                </label>
              </div>
              <label className={styles.field}>
                <span>{t("props")}</span>
                <textarea
                  className={styles.input}
                  name="props"
                  rows={2}
                  maxLength={5000}
                  value={row.propsText}
                  dir="auto"
                  onChange={(event) => update(index, { propsText: event.currentTarget.value })}
                />
              </label>
              <button
                type="button"
                className={`${styles.button} ${page.remove}`}
                aria-label={t("remove", { shot: row.shotType || t("shotType") })}
                disabled={pending || rows.length === 1}
                onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
              >
                <Trash2 aria-hidden="true" strokeWidth={1.8} />
              </button>
            </div>
          ))}
          <div className={page.rulesHeading}>
            <button
              type="button"
              className={styles.button}
              disabled={pending || rows.length >= 30}
              onClick={addRow}
            >
              <Plus className={page.icon} aria-hidden="true" strokeWidth={1.8} />
              {t("add")}
            </button>
          </div>
        </section>
      </form>
    </>
  );
}
