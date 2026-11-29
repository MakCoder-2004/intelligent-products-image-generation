import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { setLocale } from "../../i18n/set-locale";
import { getActiveBrands, getSelectedBrandId } from "../../brand/selection";
import { BrandSwitcher } from "./brand-switcher";
import styles from "./shell.module.css";

export async function ShellHeader({
  title,
  heading,
  actions,
}: {
  title: string;
  heading?: ReactNode;
  actions?: ReactNode;
}) {
  const [t, locale, brands, selectedId] = await Promise.all([
    getTranslations("Shell"),
    getLocale(),
    getActiveBrands(),
    getSelectedBrandId(),
  ]);
  const nextLocale = locale === "ar" ? "en" : "ar";

  return (
    <header className={styles.header}>
      {heading ?? <h1 className={styles.title}>{title}</h1>}
      <div className={styles.headerControls}>
        <BrandSwitcher
          brands={brands.map(({ id, name }) => ({ id, name }))}
          selectedId={selectedId}
        />
        <form action={setLocale.bind(null, nextLocale)}>
          <button className={styles.language} type="submit" aria-label={t("switchLanguage")}>
            <bdi dir={locale === "ar" ? "rtl" : "ltr"}>{t("languageCodes")}</bdi>
          </button>
        </form>
        {actions}
      </div>
    </header>
  );
}
