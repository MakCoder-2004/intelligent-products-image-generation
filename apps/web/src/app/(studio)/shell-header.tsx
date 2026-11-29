import { ChevronDown } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "../../i18n/set-locale";
import styles from "./shell.module.css";

export async function ShellHeader({ title }: { title: string }) {
  const [t, locale] = await Promise.all([getTranslations("Shell"), getLocale()]);
  const nextLocale = locale === "ar" ? "en" : "ar";

  return (
    <header className={styles.header}>
      <h1 className={styles.title}>{title}</h1>
      <div className={styles.headerControls}>
        <button className={styles.brand} type="button" disabled>
          {t("noBrand")}
          <ChevronDown className={styles.controlIcon} aria-hidden="true" strokeWidth={1.8} />
        </button>
        <form action={setLocale.bind(null, nextLocale)}>
          <button className={styles.language} type="submit" aria-label={t("switchLanguage")}>
            <bdi dir={locale === "ar" ? "rtl" : "ltr"}>{t("languageCodes")}</bdi>
          </button>
        </form>
      </div>
    </header>
  );
}
