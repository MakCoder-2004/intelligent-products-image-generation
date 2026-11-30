"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import styles from "../../../brand/studio-settings.module.css";
import { addCategory } from "./actions";

export function CategoryForm() {
  const t = useTranslations("CategoryRules");
  const [state, action, pending] = useActionState(addCategory, "idle");
  return (
    <form action={action} className={`${styles.card} ${styles.fields}`}>
      <div className={styles.rulesColumns}>
        <label className={styles.field}>
          <span>{t("nameAr")}</span>
          <input className={styles.input} name="nameAr" required maxLength={120} dir="auto" />
        </label>
        <label className={styles.field}>
          <span>{t("nameEn")}</span>
          <input className={styles.input} name="nameEn" required maxLength={120} dir="ltr" />
        </label>
      </div>
      <label className={styles.field}>
        <span>{t("firstShot")}</span>
        <input className={styles.input} name="firstShot" maxLength={120} dir="auto" />
        <span className={styles.hint}>{t("firstShotHint")}</span>
      </label>
      {state !== "idle" && (
        <p className={styles.error} role="alert">
          {t(state === "failed" ? "saveFailed" : state)}
        </p>
      )}
      <div className={styles.toolbar}>
        <button className={`${styles.button} ${styles.strong}`} disabled={pending}>
          {t(pending ? "saving" : "createCategory")}
        </button>
        <Link href="/categories" className={styles.button}>
          {t("cancelCreate")}
        </Link>
      </div>
    </form>
  );
}
