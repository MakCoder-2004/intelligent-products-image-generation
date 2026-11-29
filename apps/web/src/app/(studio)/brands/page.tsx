import { Plus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { getActiveBrands, getSelectedBrandId } from "../../../brand/selection";
import styles from "../../../brand/studio-settings.module.css";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import { BrandAssets } from "./asset-previews";
import { getBrandAssetUrls } from "./asset-urls";
import { BrandEditor } from "./brand-editor";

export default async function BrandsPage({
  searchParams,
}: {
  searchParams: Promise<{ brand?: string | string[] }>;
}) {
  const [t, query, brands, selectedId] = await Promise.all([
    getTranslations("BrandKit"),
    searchParams,
    getActiveBrands(),
    getSelectedBrandId(),
  ]);
  const id = z.uuid().safeParse(query.brand);
  const creating = query.brand === "new";
  const requestedBrand = id.success ? brands.find((brand) => brand.id === id.data) : undefined;
  const currentBrand = creating
    ? undefined
    : (requestedBrand ?? brands.find((brand) => brand.id === selectedId));
  const title = currentBrand?.name ?? t(creating ? "new" : "title");

  return (
    <div className={styles.workspace}>
      <nav className={styles.sidebar} aria-label={t("title")}>
        <h2 className={styles.sectionTitle}>{t("title")}</h2>
        {brands.map((brand) => (
          <Link
            href={`/brands?brand=${brand.id}`}
            key={brand.id}
            aria-current={currentBrand?.id === brand.id ? "page" : undefined}
          >
            <span className={styles.avatar} aria-hidden="true">
              {Array.from(brand.name)[0]?.toUpperCase()}
            </span>
            <bdi>{brand.name}</bdi>
          </Link>
        ))}
        <Link
          className={`${styles.button} ${styles.dashed}`}
          href="/brands?brand=new"
          aria-current={creating ? "page" : undefined}
        >
          <Plus aria-hidden="true" className={shell.controlIcon} strokeWidth={1.8} />
          {t("new")}
        </Link>
      </nav>

      {creating || currentBrand ? (
        <BrandEditor
          key={currentBrand?.id ?? "new"}
          id={currentBrand?.id ?? null}
          profile={
            currentBrand && {
              name: currentBrand.name,
              palette: currentBrand.palette,
              moodWords: currentBrand.moodWords,
              doRules: currentBrand.doRules,
              dontRules: currentBrand.dontRules,
            }
          }
          assets={
            currentBrand && (
              <BrandAssets id={currentBrand.id} {...await getBrandAssetUrls(currentBrand)} />
            )
          }
          header={
            <ShellHeader
              title={title}
              heading={
                <div className={styles.heading}>
                  <span className={styles.eyebrow}>{t("kit")}</span>
                  <h1 className={styles.title}>
                    <bdi>{title}</bdi>
                  </h1>
                </div>
              }
              actions={
                <button
                  className={`${styles.button} ${styles.strong}`}
                  form="brand-profile"
                  type="submit"
                >
                  {t(creating ? "create" : "save")}
                </button>
              }
            />
          }
        />
      ) : (
        <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
          <ShellHeader title={title} />
          <div className={styles.card}>
            <h2 className={styles.sectionTitle}>{t("emptyTitle")}</h2>
            <p className={styles.empty}>{t("empty")}</p>
          </div>
        </main>
      )}
    </div>
  );
}
