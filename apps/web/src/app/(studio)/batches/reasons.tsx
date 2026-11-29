import type { VariantReason } from "@ipig/core";
import { useTranslations } from "next-intl";

export function PlannerReasons({
  reasons,
  category,
}: {
  reasons: VariantReason[];
  category: string;
}) {
  const t = useTranslations("Batches.reasons");
  return (
    <ul>
      {reasons.map((reason, index) => {
        const { code, values } = reason;
        const args = { ...values };
        const message =
          code === "category_match"
            ? t(code, { category: category || values.category, shotType: values.shotType })
            : "tags" in values
              ? t(code, { ...values, tags: values.tags.join(", ") })
              : t(code, args as Record<string, string | number>);
        return <li key={`${code}-${index}`}>{message}</li>;
      })}
    </ul>
  );
}
