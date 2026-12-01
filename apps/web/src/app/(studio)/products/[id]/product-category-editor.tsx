"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { correctProductCategory, createSuggestedProductCategory } from "../actions";
import type { ProductCategoryReview } from "../library-data";
import styles from "../products.module.css";

export function ProductCategoryEditor({ brandId, productId, current, suggested, choices, proposal }: {
  brandId: string;
  productId: string;
  current?: string;
  suggested?: string;
  choices: { slug: string; label: string }[];
  proposal?: { draft: NonNullable<ProductCategoryReview["proposal"]>; label: string };
}) {
  const t = useTranslations("Products");
  const flow = useTranslations("Workflow");
  const router = useRouter();
  const [choice, setChoice] = useState<string>();
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const [pending, startTransition] = useTransition();
  const selected = choice ?? current ?? suggested ?? "";

  function save(slug: string, create = false) {
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const action = create ? createSuggestedProductCategory : correctProductCategory;
        const result = await action({ brandId, productId, slug });
        if (result.error) setFeedback({ message: t(result.error), error: true });
        else {
          setChoice(undefined);
          setFeedback({ message: t(create ? "categoryCreated" : "categorySaved") });
          router.refresh();
        }
      } catch {
        setFeedback({ message: t("saveFailed"), error: true });
      }
    });
  }

  return (
    <section className={styles.detailCard} aria-labelledby="product-category">
      <h2 id="product-category">{t("category")}</h2>
      <p className={styles.hint}>{flow(current ? "product.categoryChange" : "product.categoryHelp")}</p>
      {choices.length > 0 && <form className={`${styles.categoryActions} ${styles.categoryForm}`} onSubmit={(event) => {
        event.preventDefault();
        if (selected && selected !== current && !pending) save(selected);
      }}>
        <label className={styles.field}>
          {flow("product.categoryField")}
          <select value={selected} className={styles.input} disabled={pending} onChange={(event) => {
            setChoice(event.target.value);
            setFeedback(undefined);
          }}>
            <option value="" disabled>{t("change")}</option>
            {choices.map(({ slug, label }) => <option key={slug} value={slug}>{label}</option>)}
          </select>
        </label>
        <button type="submit" className={`${styles.button} ${styles.primary}`}
          disabled={pending || !selected || selected === current}>
          {pending ? t("saving") : t("confirm")}
        </button>
      </form>}
      {proposal && <details className={styles.proposal}>
        <summary>{t("reviewCategory", { name: proposal.label })}</summary>
        <ul>{proposal.draft.rules.map(({ shotType, bodyPlacement, props }) => (
          <li key={shotType}><bdi>{[shotType, bodyPlacement, ...props].filter(Boolean).join(" · ")}</bdi></li>
        ))}</ul>
        <button className={`${styles.button} ${styles.primary}`} type="button" disabled={pending}
          onClick={() => save(proposal.draft.slug, true)}>{t("createAndAssign")}</button>
      </details>}
      {feedback && <p className={feedback.error ? styles.error : styles.hint}
        role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
    </section>
  );
}
