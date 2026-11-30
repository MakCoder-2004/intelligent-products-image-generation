"use client";

import { Pause, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { updateBatchStatus } from "../actions";
import styles from "./batch-run.module.css";

export function BatchControls({
  id,
  status,
  ownerPresent,
}: {
  id: string;
  status: string;
  ownerPresent: boolean;
}) {
  const t = useTranslations("Batches.progress");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<"controlUnavailable" | "controlFailed">();
  const paused = status === "paused";
  const canControl = paused || status === "queued" || status === "running";
  const toggle = paused ? "resume" : "pause";

  function submit(control: "pause" | "resume" | "cancel") {
    setError(undefined);
    startTransition(async () => {
      const result = await updateBatchStatus(id, control);
      setError(result.error);
    });
  }

  return (
    <>
      {canControl && (
        <>
          {(!paused || !ownerPresent) && (
            <button
              type="button"
              className={styles.control}
              disabled={pending}
              onClick={() => submit(toggle)}
            >
              {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {t(toggle)}
            </button>
          )}
          <button
            type="button"
            className={styles.control}
            data-variant="danger"
            disabled={pending}
            onClick={() => submit("cancel")}
          >
            {t("cancel")}
          </button>
        </>
      )}
      {error && (
        <p className={styles.controlError} role="alert">
          {t(error)}
        </p>
      )}
    </>
  );
}
