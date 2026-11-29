import { listBrandBatches } from "@ipig/db";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getSelectedBrandId, querySelectedBrandList } from "../../../brand/selection";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import styles from "./batches.module.css";

export default async function BatchesPage() {
  const [t, brandId, batches] = await Promise.all([
    getTranslations("Batches"),
    getSelectedBrandId(),
    querySelectedBrandList(listBrandBatches),
  ]);
  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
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
            </li>
          ))}
        </ul>
      ) : (
        <p className={shell.emptyState}>{t(brandId ? "empty" : "noBrand")}</p>
      )}
    </main>
  );
}
