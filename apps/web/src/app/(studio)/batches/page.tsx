import { listBrandBatchProgress } from "@ipig/db/batch-queries";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { getSelectedBrandId, querySelectedBrandList } from "../../../brand/selection";
import { WorkflowNotice, workflowStyles } from "../../../components/workflow-notice";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import styles from "./batches.module.css";
import { RefreshBatch } from "./[id]/refresh-batch";
import { isBatchActive } from "./[id]/run-data";

export default async function BatchesPage() {
  const [t, flow, format, brandId, batches] = await Promise.all([
    getTranslations("Batches"),
    getTranslations("Workflow"),
    getFormatter(),
    getSelectedBrandId(),
    querySelectedBrandList(listBrandBatchProgress),
  ]);
  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <RefreshBatch active={batches.some(({ status, running }) => isBatchActive(status) || running > 0)} />
      <ShellHeader
        title={t("title")}
        actions={
          brandId && (
            <Link href="/batches/new" className={styles.primary}>
              {t("newBatch")}
            </Link>
          )
        }
      />
      {batches.length ? (
        <ul className={styles.batchList}>
          {batches.map((batch) => (
            <li key={batch.id}>
              <Link href={`/batches/${batch.id}`}>
                <bdi>{batch.name ?? t("title")}</bdi>
              </Link>
              <span>{t(`statuses.${batch.status}`)}</span>
              <bdi className={styles.mono}>
                {t("progress.completedCount", {
                  settled: format.number(batch.settled),
                  total: format.number(batch.total),
                })}
              </bdi>
            </li>
          ))}
        </ul>
      ) : brandId ? (
        <p className={shell.emptyState}>{t("empty")}</p>
      ) : <WorkflowNotice title={flow("brand.title")} detail={t("noBrand")}
        action={<Link href="/brands?brand=new" className={workflowStyles.action}>{flow("brand.action")}</Link>} />}
    </main>
  );
}
