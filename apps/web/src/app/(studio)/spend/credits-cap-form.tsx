"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { saveCreditsCap } from "./actions";
import styles from "./spend.module.css";

export function CreditsCapForm({ cap }: { cap: string }) {
  const t = useTranslations("Spend");
  const [value, setValue] = useState(cap);
  const [result, action, pending] = useActionState(saveCreditsCap, undefined);
  return (
    <form action={action} className={styles.capForm}>
      <label className={styles.capField}>
        {t("fallbackThreshold")}
        <span className={styles.capInput} dir="ltr">
          <span aria-hidden>$</span>
          <input name="cap" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)}
            aria-label={t("fallbackThreshold")} aria-invalid={result === "invalid" || undefined} />
        </span>
      </label>
      <small>{t("clearCap")}</small>
      <div className={styles.capActions}>
        <button type="submit" disabled={pending}>{t(pending ? "savingCap" : "saveCap")}</button>
        {result === "invalid" && <small className={styles.capError} role="alert">{t("invalidCap")}</small>}
        {result === "saved" && <small role="status">{t("savedCap")}</small>}
      </div>
    </form>
  );
}
