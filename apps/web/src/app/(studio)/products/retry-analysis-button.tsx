"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { retryAnalysis } from "./actions";
import styles from "./products.module.css";

export function RetryAnalysisButton({
  brandId,
  productId,
}: {
  brandId: string;
  productId: string;
}) {
  const t = useTranslations("Products");
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function retry() {
    setError(undefined);
    setPending(true);
    try {
      const result = await retryAnalysis({ brandId, productId });
      if (result.error) setError(t(result.error));
      else router.refresh();
    } catch {
      setError(t("retryFailed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={`${styles.button} ${styles.compact}`}
        disabled={pending}
        onClick={retry}
      >
        {t(pending ? "retryingAnalysis" : "retryAnalysis")}
      </button>
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </>
  );
}
