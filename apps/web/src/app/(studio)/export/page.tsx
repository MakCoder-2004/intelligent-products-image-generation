import { listBrandExports } from "@ipig/db/export-queries";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { getActiveBrands, getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import { ExportStatusDialog } from "./export-status-dialog";
import styles from "./export.module.css";

export default async function ExportPage({ searchParams }: {
  searchParams: Promise<{ export?: string | string[] }>;
}) {
  const [search, brandId, brands, t, format] = await Promise.all([
    searchParams, getSelectedBrandId(), getActiveBrands(), getTranslations("Export"), getFormatter(),
  ]);
  const recent = brandId ? await withDatabase((db) => listBrandExports(db, brandId, 10)) : [];
  const id = z.uuid().safeParse(search.export).data;
  return (
    <main className={shell.main} id="main-content" tabIndex={-1}>
      <ShellHeader title={t("history")} />
      <div className={styles.history}>
        <Link href="/review">{t("backToReview")}</Link>
        {recent.length ? <ul>{recent.map(({ id, createdAt }) => (
          <li key={id}>
            <bdi>{format.dateTime(createdAt, { dateStyle: "medium", timeStyle: "medium" })}</bdi>
            <Link className={styles.secondary} href={`/export?export=${id}`}>{t("viewStatus")}</Link>
          </li>
        ))}</ul> : <p>{t("noExports")}</p>}
      </div>
      {id && brandId && <ExportStatusDialog key={id} id={id} brandId={brandId}
        brandName={brands.find((brand) => brand.id === brandId)?.name} />}
    </main>
  );
}
