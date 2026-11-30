"use client";

import { availableFormats } from "@ipig/canvas/formats";
import { allLayers, canvasFormatId, type CanvasDocument } from "@ipig/canvas/schema";
import {
  templateFields,
  type PlaceholderBinding,
  type TemplateBindings,
} from "@ipig/canvas/templates";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState, useTransition, type FormEvent } from "react";
import {
  changeCanvasTemplate,
  queueCanvasTemplate,
  saveCanvasTemplate,
  singleTemplateStatus,
} from "./template-actions";
import type { TemplateCard } from "./template-data";
import styles from "./editor.module.css";
import { formatLabel } from "./image-tools";

type TemplateError = "invalid" | "conflict" | "failed" | "duplicateName" | "noTargets";
type Prompt =
  { action: "save" } | { action: "rename" | "duplicate" | "delete"; template: TemplateCard };

export function useTemplateApply(
  id: string,
  flush: () => Promise<string | null>,
  reload: () => void,
) {
  const [queued, setQueued] = useState<string>();
  const [error, setError] = useState<TemplateError>();
  const [starting, start] = useTransition();
  const onComplete = useEffectEvent(reload);
  const request = useRef<{ id: string; templateId: string; revision: string }>(null);

  useEffect(() => {
    if (!queued) return;
    let active = true;
    let timeout: number;
    async function poll(appId: string) {
      try {
        const result = await singleTemplateStatus(appId, id);
        if (!active) return;
        if (result?.status === "completed" && !result.failed) {
          onComplete();
          return;
        }
        if (!result || result.status !== "running") {
          setQueued(undefined);
          setError("failed");
          return;
        }
        setError(undefined);
      } catch {
        if (!active) return;
        setError("failed");
      }
      timeout = window.setTimeout(() => void poll(appId), 1000);
    }
    timeout = window.setTimeout(() => void poll(queued), 600);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [id, queued]);

  function apply(templateId: string) {
    if (starting || queued) return;
    setError(undefined);
    start(async () => {
      try {
        const revision = await flush();
        if (!revision) {
          setError("conflict");
          return;
        }
        if (request.current?.templateId !== templateId || request.current.revision !== revision) {
          request.current = { id: crypto.randomUUID(), templateId, revision };
        }
        const result = await queueCanvasTemplate({
          id: request.current.id,
          templateId,
          scope: { type: "single", designId: id, revision },
        });
        if (result.error) setError(result.error);
        else {
          request.current = null;
          setQueued(result.id);
        }
      } catch {
        setError("failed");
      }
    });
  }

  return { apply, busy: starting || !!queued, error };
}

export function useTemplateLibrary(
  designId: string,
  initial: TemplateCard[] | undefined,
  flush: () => Promise<string | null>,
) {
  const [cards, setCards] = useState(initial);
  const [prompt, setPrompt] = useState<Prompt>();
  const [error, setError] = useState<TemplateError>();
  const [pending, start] = useTransition();

  function open(next: Prompt) {
    setError(undefined);
    setPrompt(next);
  }

  function submit(name: string, bindings: TemplateBindings) {
    if (!prompt || pending) return;
    setError(undefined);
    start(async () => {
      try {
        if (prompt.action === "save") {
          const revision = await flush();
          if (!revision) {
            setError("conflict");
            return;
          }
          const result = await saveCanvasTemplate({ designId, name, revision, bindings });
          if (result.error) {
            setError(result.error);
            return;
          }
          setCards((items) => [result.template, ...(items ?? [])]);
        } else {
          const { action, template } = prompt;
          const result = await changeCanvasTemplate({
            action,
            designId,
            id: template.id,
            ...(action !== "delete" && { name }),
          });
          if (result.error) {
            setError(result.error);
            return;
          }
          if (result.template) {
            const copy = result.template;
            setCards((items) => [copy, ...(items ?? [])]);
          } else if (result.deleted) {
            setCards((items) => items?.filter(({ id }) => id !== template.id));
          } else {
            const newName = result.name ?? name;
            setCards((items) =>
              items?.map((item) => (item.id === template.id ? { ...item, name: newName } : item)),
            );
          }
        }
        setPrompt(undefined);
      } catch {
        setError("failed");
      }
    });
  }

  return { cards, prompt, error, pending, open, submit, close: () => setPrompt(undefined) };
}

export function TemplateLibrary({
  library,
  apply,
}: {
  library: ReturnType<typeof useTemplateLibrary>;
  apply: ReturnType<typeof useTemplateApply>;
}) {
  const t = useTranslations("Templates");
  if (!library.cards) return <p className={styles.muted}>{t("unavailable")}</p>;
  return (
    <>
      {!library.cards.length && <p className={styles.muted}>{t("empty")}</p>}
      {apply.busy && <p role="status">{t("applying")}</p>}
      {apply.error && (
        <p role="alert" className={styles.toolError}>
          {t(`errors.${apply.error}`)}
        </p>
      )}
      <ul className={styles.templateGrid}>
        {library.cards.map((template) => (
          <li key={template.id}>
            <button
              type="button"
              className={styles.templateCard}
              aria-label={t("applyNamed", { name: template.name })}
              onClick={() => apply.apply(template.id)}
            >
              {template.url ? (
                <img src={template.url} alt="" loading="lazy" />
              ) : (
                <span aria-hidden />
              )}
              <bdi>{template.name}</bdi>
            </button>
            <details className={styles.details}>
              <summary>{t("manage")}</summary>
              {(["rename", "duplicate", "delete"] as const).map((action) => (
                <button
                  key={action}
                  type="button"
                  className={styles.button}
                  onClick={() => library.open({ action, template })}
                >
                  {t(action)}
                </button>
              ))}
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

export function TemplateDialog({
  library,
  document,
}: {
  library: ReturnType<typeof useTemplateLibrary>;
  document: CanvasDocument;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { close, error, pending, prompt } = library;
  const t = useTranslations("Templates");
  const locale = useLocale();
  const [bindings, setBindings] = useState<TemplateBindings>({});
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  if (!prompt) return null;
  const { action } = prompt;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    library.submit(String(new FormData(event.currentTarget).get("name") ?? ""), bindings);
  }

  function update(format: string, binding: Partial<PlaceholderBinding> & { layerId: string }) {
    setBindings((current) => {
      const existing = current[format] ?? [];
      const rest = existing.filter(({ layerId }) => layerId !== binding.layerId);
      const previous = existing.find(({ layerId }) => layerId === binding.layerId);
      return {
        ...current,
        [format]: binding.field
          ? [
              ...rest,
              {
                layerId: binding.layerId,
                field: binding.field,
                locale: binding.locale ?? previous?.locale ?? (locale === "ar" ? "ar" : "en"),
              },
            ]
          : rest,
      };
    });
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="template-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h2 id="template-dialog-title">{t(action)}</h2>
      <form className={styles.controls} onSubmit={save}>
        {action === "delete" ? (
          <p>{t("confirmDelete", { name: prompt.template.name })}</p>
        ) : (
          <label className={styles.field}>
            <span>{t("name")}</span>
            <input
              name="name"
              dir="auto"
              required
              maxLength={100}
              disabled={pending}
              defaultValue={action === "rename" ? prompt.template.name : ""}
              autoFocus
            />
          </label>
        )}
        {action === "save" &&
          availableFormats(document).map((format) => {
            const id = canvasFormatId(format.size);
            const text = allLayers(format.layers).filter((layer) => layer.type === "text");
            if (!text.length) return null;
            return (
              <fieldset className={styles.controls} key={id} disabled={pending}>
                <legend>{t("bindings", { format: formatLabel(format.size) })}</legend>
                {text.map((layer, index) => {
                  const bound = bindings[id]?.find(({ layerId }) => layerId === layer.id);
                  return (
                    <div className={styles.fieldGrid} key={layer.id}>
                      <label className={styles.field}>
                        <span>
                          {t("placeholder")} ·{" "}
                          <bdi>{layer.name || layer.text || t("layer", { number: index + 1 })}</bdi>
                        </span>
                        <select
                          value={bound?.field ?? ""}
                          onChange={({ target }) => {
                            const field = templateFields.find((item) => item === target.value);
                            update(id, { layerId: layer.id, field });
                          }}
                        >
                          <option value="">{t("fixedText")}</option>
                          {templateFields.map((field) => (
                            <option key={field} value={field}>
                              {t(`fields.${field}`)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {bound && (
                        <label className={styles.field}>
                          <span>{t("valueLanguage")}</span>
                          <select
                            value={bound.locale}
                            onChange={({ target }) =>
                              update(id, {
                                ...bound,
                                locale: target.value === "ar" ? "ar" : "en",
                              })
                            }
                          >
                            <option value="ar">{t("languages.ar")}</option>
                            <option value="en">{t("languages.en")}</option>
                          </select>
                        </label>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            );
          })}
        {error && (
          <p role="alert" className={styles.toolError}>
            {t(`errors.${error}`)}
          </p>
        )}
        <div className={styles.dialogHeader}>
          <button type="button" className={styles.button} disabled={pending} onClick={close}>
            {t("cancel")}
          </button>
          <button type="submit" className={styles.primary} disabled={pending}>
            {t(pending ? "working" : action)}
          </button>
        </div>
      </form>
    </dialog>
  );
}
