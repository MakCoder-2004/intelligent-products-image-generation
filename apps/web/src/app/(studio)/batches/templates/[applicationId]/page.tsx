import { createStorage } from "@ipig/db/storage";
import { getTemplateApplication, listTemplateResults } from "@ipig/db/template-queries";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../../brand/selection";
import { ShellHeader } from "../../../shell-header";
import shell from "../../../shell.module.css";
import { RefreshBatch } from "../../[id]/refresh-batch";
import { UndoTemplate } from "../undo-template";
import styles from "../templates.module.css";

export default async function TemplateApplicationPage({
  params,
}: {
  params: Promise<{ applicationId: string }>;
}) {
  const [{ applicationId }, brandId, t] = await Promise.all([
    params,
    getSelectedBrandId(),
    getTranslations("Templates"),
  ]);
  if (!brandId || !z.uuid().safeParse(applicationId).success) notFound();
  const application = await withDatabase((db) =>
    db.transaction(
      async (tx) => {
        const app = await getTemplateApplication(tx, brandId, applicationId);
        if (!app || app.scope.type === "single") return;
        const results = await listTemplateResults(tx, applicationId);
        return { ...app, scope: app.scope, results };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
  if (!application) notFound();
  const { scope, done, failed, total, status } = application;
  const backHref =
    scope.type === "batch"
      ? `/batches/${scope.batchId}${scope.provider ? `?provider=${scope.provider}` : ""}`
      : scope.type === "selection" ? "/review?decision=approved" : `/review?${new URLSearchParams(
          Object.entries(scope.filters).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )}`;
  const storage = createStorage(brandId);
  const results = await (async () => {
    try {
      return await Promise.all(
        application.results.map(async (result) => ({
          ...result,
          url: result.thumbnailKey ? await storage.signedUrl(result.thumbnailKey) : null,
        })),
      );
    } finally {
      storage.close();
    }
  })();

  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <RefreshBatch active={status === "running"} />
      <ShellHeader
        title={application.templateName}
        actions={
          <Link className={shell.language} href={backHref}>
            {t(scope.type === "batch" ? "backToBatch" : "backToReview")}
          </Link>
        }
      />
      <section className={styles.progress} aria-label={t("progress")}>
        <p role="status">
          {t("totals", { done, failed, total })}
          {status === "undone" && <> · {t("undone")}</>}
        </p>
        <progress aria-label={t("progress")} value={done + failed} max={total} />
        {status === "completed" && done > 0 && <UndoTemplate id={applicationId} />}
      </section>
      <ul className={styles.results}>
        {results.map(({ id, designId, sku, position, url, status }) => (
          <li key={id} className={styles.result}>
            <div className={styles.thumbnail}>{url && <img src={url} alt="" loading="lazy" />}</div>
            <strong>
              <bdi>{sku ?? t("image")}</bdi> · {t("variant", { position: position ?? 1 })}
            </strong>
            <span>{t(`states.${status}`)}</span>
            {designId && status !== "undone" && (
              <Link
                className={shell.language}
                href={`/canvas/${designId}?from=template&application=${applicationId}`}
              >
                {t("openEditor")}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
