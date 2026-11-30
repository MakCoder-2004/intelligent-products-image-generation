import { getTranslations } from "next-intl/server";
import { withDatabase } from "../../../brand/selection";
import { preferredStudioProvider, studioProviderMode } from "../../../brand/studio-provider";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import styles from "../studio-overview.module.css";
import { modelPreferences } from "./preferences";
import { ProviderForm } from "./provider-form";

export default async function SettingsPage() {
  const [t, { primary, codex, openai }] = await Promise.all([
    getTranslations("StudioSettings"),
    withDatabase(async (db) => ({
      primary: await preferredStudioProvider(db),
      codex: await modelPreferences(db, "codex"),
      openai: await modelPreferences(db, "openai"),
    })),
  ]);
  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <ShellHeader title={t("title")} />
      <div className={styles.content}>
        <ProviderForm
          primary={primary}
          mode={studioProviderMode()}
          creditsConfigured={!!process.env.OPENAI_API_KEY?.trim()}
          models={{ codex, openai }}
        />
      </div>
    </main>
  );
}
