import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import type en from "../../../messages/en.json";
import { ShellHeader } from "./shell-header";
import styles from "./shell.module.css";

type Section = keyof typeof en.Pages;

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className={styles.main} id="main-content" tabIndex={-1}>
      <ShellHeader title={title} />
      {children}
    </main>
  );
}

export async function SectionPage({ section }: { section: Section }) {
  const t = await getTranslations(`Pages.${section}`);

  return (
    <Panel title={t("title")}>
      <p className={styles.emptyState}>{t("empty")}</p>
    </Panel>
  );
}
