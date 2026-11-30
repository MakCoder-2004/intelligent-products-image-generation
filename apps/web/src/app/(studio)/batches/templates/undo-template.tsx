"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { undoCanvasTemplate } from "../../../../canvas/template-actions";
import shell from "../../shell.module.css";
import styles from "./templates.module.css";

export function UndoTemplate({ id }: { id: string }) {
  const t = useTranslations("Templates");
  const router = useRouter();
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className={styles.actions}>
      <button
        type="button"
        className={shell.language}
        disabled={pending}
        onClick={() => {
          setError(false);
          start(async () => {
            try {
              if (await undoCanvasTemplate(id)) router.refresh();
              else setError(true);
            } catch {
              setError(true);
            }
          });
        }}
      >
        {t(pending ? "working" : "undo")}
      </button>
      {error && (
        <p role="alert" className={styles.error}>
          {t("errors.failed")}
        </p>
      )}
    </div>
  );
}
