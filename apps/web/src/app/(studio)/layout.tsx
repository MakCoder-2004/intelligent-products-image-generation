import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { NavigationRail } from "./navigation-rail";
import styles from "./shell.module.css";

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("Shell");

  return (
    <div className={styles.frame}>
      <a className={styles.skipLink} href="#main-content">{t("skipToContent")}</a>
      <NavigationRail />
      <div className={styles.workspace}>
        {children}
      </div>
    </div>
  );
}
