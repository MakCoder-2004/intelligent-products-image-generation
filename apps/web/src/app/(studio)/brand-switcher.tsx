"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";
import { switchBrand } from "../../brand/switch-action";
import styles from "./shell.module.css";
import controls from "../../brand/studio-settings.module.css";

export function BrandSwitcher({
  brands,
  selectedId,
}: {
  brands: { id: string; name: string }[];
  selectedId: string | undefined;
}) {
  const t = useTranslations("BrandSelector");
  const shell = useTranslations("Shell");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  if (!brands.length) {
    return (
      <Link className={`${styles.brand} ${controls.switchLink}`} href="/brands">
        {shell("noBrand")}
      </Link>
    );
  }

  return (
    <div className={controls.switcher}>
      <select
        className={`${styles.brand} ${controls.switchSelect}`}
        aria-label={t("label")}
        value={selectedId ?? ""}
        disabled={pending}
        onChange={(event) => {
          const id = event.currentTarget.value;
          setError(false);
          startTransition(async () => {
            try {
              setError(!(await switchBrand(id)));
            } catch {
              setError(true);
            }
          });
        }}
      >
        {brands.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown className={styles.controlIcon} aria-hidden="true" strokeWidth={1.8} />
      {error && (
        <span className={controls.switchError} role="alert">
          {t("error")}
        </span>
      )}
    </div>
  );
}
