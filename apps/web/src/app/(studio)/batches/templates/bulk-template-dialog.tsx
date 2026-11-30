"use client";

import type { templateScopeSchema } from "@ipig/db/template-queries";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import type { z } from "zod";
import { queueCanvasTemplate } from "../../../../canvas/template-actions";
import shell from "../../shell.module.css";
import styles from "./templates.module.css";

export type BulkTemplateScope = Exclude<z.infer<typeof templateScopeSchema>, { type: "single" }>;

export function BulkTemplateDialog({ choices, scope, onClose }: {
  choices: { id: string; name: string }[];
  scope: BulkTemplateScope;
  onClose: () => void;
}) {
  const t = useTranslations("Templates");
  const router = useRouter();
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string>(null);
  const [templateId, selectTemplate] = useState("");
  const [selection, setSelection] = useState<"all" | "filtered">("filtered");
  const [error, setError] = useState<"invalid" | "noTargets" | "failed">();
  const [pending, start] = useTransition();

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const id = request.current ??= crypto.randomUUID();
    const target = scope.type === "batch" && selection === "all"
      ? { type: "batch", batchId: scope.batchId } : scope;
    setError(undefined);
    start(async () => {
      try {
        const result = await queueCanvasTemplate({ id, templateId, scope: target });
        if (result.error) {
          setError(result.error);
          return;
        }
        close();
        router.push(`/batches/templates/${result.id}`);
      } catch {
        setError("failed");
      }
    });
  }

  return (
    <dialog ref={dialog} aria-labelledby={title} className={styles.dialog}
      onCancel={(event) => { event.preventDefault(); if (!pending) close(); }}>
      <h2 id={title}>{t(scope.type === "filtered" ? "applyFiltered" : "apply")}</h2>
      <form className={styles.form} onSubmit={apply}>
        {choices.length === 0 ? <p>{t("empty")}</p> : (
          <>
            <label>
              <span>{t("choose")}</span>
              <select required value={templateId} disabled={pending}
                onChange={({ target }) => { request.current = null; selectTemplate(target.value); }}>
                <option value="">{t("select")}</option>
                {choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            {scope.type === "batch" && scope.provider && (
              <label>
                <span>{t("scope")}</span>
                <select value={selection} disabled={pending} onChange={({ target }) => {
                  request.current = null;
                  setSelection(target.value === "all" ? "all" : "filtered");
                }}>
                  <option value="filtered">{t("filtered")}</option>
                  <option value="all">{t("wholeBatch")}</option>
                </select>
              </label>
            )}
          </>
        )}
        {error && <p role="alert" className={styles.error}>{t(`errors.${error}`)}</p>}
        <div className={styles.actions}>
          <button type="button" disabled={pending} className={shell.language} onClick={close}>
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
  );
}
