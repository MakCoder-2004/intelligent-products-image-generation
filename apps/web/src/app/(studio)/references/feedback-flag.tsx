"use client";

import { isHighRejection, type ReferenceFeedback } from "@ipig/core";
import { rejectionReasonSchema } from "@ipig/db/review-input";
import { TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import styles from "./references.module.css";

export function FeedbackFlag({ feedback }: { feedback?: ReferenceFeedback }) {
  const t = useTranslations("References.reviewFeedback");
  const review = useTranslations("Review.choices");
  const format = useFormatter();
  if (!feedback || !isHighRejection(feedback)) return null;
  const reasons = feedback.topReasons.map(({ reason, count }) => {
    const code = rejectionReasonSchema.safeParse(reason);
    return t("reason", { reason: code.success ? review(code.data) : reason, count });
  });
  return <span className={styles.feedbackFlag}>
    <span>
      <TriangleAlert aria-hidden />
      {t("flag", { rejected: feedback.rejected, reviewed: feedback.reviewed })}
    </span>
    {!!reasons.length && <span>{format.list(reasons)}</span>}
  </span>;
}
