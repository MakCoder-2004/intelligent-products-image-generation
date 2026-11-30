"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { queueCanvasTemplate } from "../../../../canvas/template-actions";
import type { ProviderFilter } from "../provider-filter";
import shell from "../../shell.module.css";
import styles from "../templates/templates.module.css";

type Choice = { id: string; name: string };

export function BatchTemplateButton({
  batchId,
  filter,
  choices,
  applications,
  eligible,
}: {
  batchId: string;
  filter: ProviderFilter;
  choices: Choice[];
  applications: Choice[];
  eligible: boolean;
}) {
  const t = useTranslations("Templates");
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<{ id: string; templateId: string; provider: ProviderFilter }>(null);
  const [templateId, selectTemplate] = useState("");
  const [selection, setSelection] = useState<"all" | "filtered">("filtered");
  const [error, setError] = useState<"invalid" | "noTargets" | "failed">();
  const [pending, start] = useTransition();

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const provider = selection === "filtered" ? filter : "all";
    if (request.current?.templateId !== templateId || request.current.provider !== provider) {
      request.current = { id: crypto.randomUUID(), templateId, provider };
    }
    const id = request.current.id;
    setError(undefined);
    start(async () => {
      try {
        const result = await queueCanvasTemplate({
          id,
          templateId,
          scope: { type: "batch", batchId, ...(provider !== "all" && { provider }) },
        });
        if (result.error) {
          setError(result.error);
          return;
        }
        dialog.current?.close();
        request.current = null;
        router.push(`/batches/templates/${result.id}`);
      } catch {
        setError("failed");
      }
    });
  }

  return (
    <>
      {eligible && (
        <button
          type="button"
          className={shell.language}
          onClick={() => {
            setError(undefined);
            dialog.current?.showModal();
          }}
        >
          {t("apply")}
        </button>
      )}
      {applications.length > 0 && (
        <details className={styles.history}>
          <summary>{t("history")}</summary>
          <ul>
            {applications.map(({ id, name }) => (
              <li key={id}>
                <Link href={`/batches/templates/${id}`}>
                  <bdi>{name}</bdi>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="batch-template-title"
        className={styles.dialog}
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <h2 id="batch-template-title">{t("apply")}</h2>
        <form className={styles.form} onSubmit={apply}>
          {choices.length === 0 ? (
            <p>{t("empty")}</p>
          ) : (
            <>
              <label>
                <span>{t("choose")}</span>
                <select
                  required
                  value={templateId}
                  disabled={pending}
                  onChange={({ target }) => selectTemplate(target.value)}
                >
                  <option value="">{t("select")}</option>
                  {choices.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {filter !== "all" && (
                <label>
                  <span>{t("scope")}</span>
                  <select
                    value={selection}
                    disabled={pending}
                    onChange={({ target }) =>
                      setSelection(target.value === "all" ? "all" : "filtered")
                    }
                  >
                    <option value="filtered">{t("filtered")}</option>
                    <option value="all">{t("wholeBatch")}</option>
                  </select>
                </label>
              )}
            </>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {t(`errors.${error}`)}
            </p>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              disabled={pending}
              className={shell.language}
              onClick={() => dialog.current?.close()}
            >
              {t("cancel")}
            </button>
            {choices.length > 0 && (
              <button type="submit" className={shell.language} disabled={pending || !templateId}>
                {t(pending ? "working" : "apply")}
              </button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
