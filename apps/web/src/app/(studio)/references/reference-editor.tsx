"use client";

import type { ProviderId, ReferenceFeedback, StyleRecipe } from "@ipig/core";
import { Archive } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { archiveReferenceAction, queueRecipeAction, saveRecipeAction } from "./actions";
import { FeedbackFlag } from "./feedback-flag";
import { RecipeFields, recipeFormInput } from "./recipe-fields";
import { ProviderSelect } from "./reference-controls";
import styles from "./references.module.css";

type EditorFeedback =
  Exclude<Awaited<ReturnType<typeof saveRecipeAction>>, object> | "queueFailed" | "archiveFailed";

export function ReferenceEditor({
  referenceId,
  backHref,
  title,
  thumbnail,
  original,
  status,
  jobId,
  provider,
  reviewFeedback,
  styleRecipe,
  categories,
  tags,
  shotTypes,
  placements,
}: {
  referenceId: string;
  backHref: string;
  title: string;
  thumbnail?: string;
  original?: string;
  status: "pending" | "running" | "completed" | "failed";
  jobId: string | null;
  provider: ProviderId;
  reviewFeedback?: ReferenceFeedback;
  styleRecipe: {
    recipe: StyleRecipe;
    provider: ProviderId | null;
    model: string | null;
    estimatedCostUsd: string | null;
  } | null;
  categories: { slug: string; nameAr: string }[];
  tags: string[];
  shotTypes: string[];
  placements: string[];
}) {
  const formId = useId();
  const t = useTranslations("References");
  const format = useFormatter();
  const router = useRouter();
  const [preferredProvider, setPreferredProvider] = useState(provider);
  const [feedback, setFeedback] = useState<EditorFeedback>();
  const [fieldErrors, setFieldErrors] = useState<{ categories: boolean; evidence: string[] }>();
  const [busy, startTransition] = useTransition();
  const extracting = !!jobId && (status === "pending" || status === "running");
  const recipe = styleRecipe?.recipe;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recipe || busy || extracting) return;
    const form = new FormData(event.currentTarget);
    const input = recipeFormInput(form, recipe);
    setFeedback(undefined);
    setFieldErrors(undefined);
    startTransition(async () => {
      try {
        const result = await saveRecipeAction(referenceId, input);
        if (typeof result === "string") {
          setFeedback(result);
          if (result === "saved") router.refresh();
        } else {
          const keys = form.getAll("slot");
          setFieldErrors({
            categories: result.fieldErrors.categories,
            evidence: result.fieldErrors.evidence.map((index) => String(keys[index])),
          });
          if (result.otherErrors) setFeedback("invalidRecipe");
        }
      } catch {
        setFeedback("saveFailed");
      }
    });
  }

  function queue() {
    setFeedback(undefined);
    setFieldErrors(undefined);
    startTransition(async () => {
      try {
        if (await queueRecipeAction(referenceId, preferredProvider)) router.refresh();
        else setFeedback("queueFailed");
      } catch {
        setFeedback("queueFailed");
      }
    });
  }

  function archive() {
    setFeedback(undefined);
    startTransition(async () => {
      try {
        if (await archiveReferenceAction(referenceId)) {
          router.replace(backHref);
          router.refresh();
        } else setFeedback("archiveFailed");
      } catch {
        setFeedback("archiveFailed");
      }
    });
  }

  return (
    <aside className={styles.inspector} aria-label={t("recipe")}>
      <header className={styles.inspectorHeader}>
        <a
          className={styles.preview}
          href={original}
          target="_blank"
          rel="noreferrer"
          aria-label={t("openOriginal")}
        >
          <img src={thumbnail} alt="" />
        </a>
        <div className={styles.inspectorTitle}>
          <h2 className={styles.fileName}>
            <bdi dir="ltr">{title}</bdi>
          </h2>
          <span className={styles.muted}>{t("recipe")}</span>
          <span className={styles.editorStatus} data-status={status} role="status">
            {t(`statuses.${status}`)}
          </span>
        </div>
        <button
          type="button"
          className={styles.remove}
          aria-label={t("archive")}
          title={t("archive")}
          onClick={archive}
          disabled={busy}
        >
          <Archive className={styles.icon} aria-hidden="true" />
        </button>
      </header>
      <div className={styles.inspectorBody}>
        <FeedbackFlag feedback={reviewFeedback} />
        {styleRecipe?.provider && (
          <div className={styles.metadata}>
            <span className={styles.provider} data-provider={styleRecipe.provider}>
              {t(`providers.${styleRecipe.provider}`)}
            </span>
            {styleRecipe.model && <bdi dir="ltr">{styleRecipe.model}</bdi>}
            {styleRecipe.estimatedCostUsd !== null && (
              <bdi className={styles.number} dir="ltr">
                {format.number(Number(styleRecipe.estimatedCostUsd), {
                  style: "currency",
                  currency: "USD",
                  maximumFractionDigits: 6,
                })}
              </bdi>
            )}
          </div>
        )}
        {status === "failed" && <p className={styles.error}>{t("extractionFailed")}</p>}
        {feedback && (
          <p
            className={feedback === "saved" ? styles.muted : styles.error}
            role={feedback === "saved" ? "status" : "alert"}
          >
            {t(`feedback.${feedback}`)}
          </p>
        )}
        {recipe && !extracting && (
          <form id={formId} key={jobId ?? "saved"} onSubmit={save}>
            <fieldset className={styles.formFields} disabled={busy}>
              <RecipeFields
                recipe={recipe}
                categories={categories}
                tags={tags}
                shotTypes={shotTypes}
                placements={placements}
                fieldErrors={fieldErrors}
              />
            </fieldset>
          </form>
        )}
        {!recipe && extracting && <p className={styles.muted}>{t("recipePending")}</p>}
      </div>
      <footer className={styles.footer}>
        <ProviderSelect
          value={preferredProvider}
          onChange={setPreferredProvider}
          disabled={busy || extracting}
        />
        <button
          type="button"
          className={styles.button}
          onClick={queue}
          disabled={busy || extracting}
        >
          {t(status === "failed" ? "retry" : "reextract")}
        </button>
        {recipe && (
          <button
            type="submit"
            form={formId}
            className={`${styles.button} ${styles.strong}`}
            disabled={busy || extracting}
          >
            {t("save")}
          </button>
        )}
      </footer>
    </aside>
  );
}
