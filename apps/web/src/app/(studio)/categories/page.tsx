import { listCategories, listCategoryReferences, listCategoryShotRules } from "@ipig/db";
import { defaultCategories } from "@ipig/db/seed/categories";
import { createStorage } from "@ipig/db/storage";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { getSelectedBrandId, querySelectedBrandList, withDatabase } from "../../../brand/selection";
import styles from "../../../brand/studio-settings.module.css";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import categoryStyles from "./categories.module.css";
import { RuleEditor } from "./rule-editor";
import { CategoryForm } from "./category-form";

async function getMatchedReferences(categoryId: string) {
  const brandId = await getSelectedBrandId();
  if (!brandId) return [];
  const references = await querySelectedBrandList((db, id) =>
    listCategoryReferences(db, id, categoryId),
  );
  if (!references.length) return [];
  const storage = createStorage(brandId);
  try {
    return await Promise.all(
      references.map(async ({ id, image }) => ({
        id,
        url: await storage.signedUrl(image.thumbnail.key),
      })),
    );
  } finally {
    storage.close();
  }
}

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[]; new?: string | string[] }>;
}) {
  const [t, query, stored] = await Promise.all([
    getTranslations("CategoryRules"),
    searchParams,
    withDatabase(listCategories),
  ]);
  const categories = stored;
  const active = query.new === "1" ? undefined : categories.find(({ slug }) => slug === query.category) ?? categories[0];
  const canReset = active && defaultCategories.some(({ slug }) => slug === active.slug);
  const add = <Link className={styles.button} href="/categories?new=1">{t("createCategory")}</Link>;
  const [rules, references] = active
    ? await Promise.all([
        withDatabase((db) => listCategoryShotRules(db, active.id)),
        getMatchedReferences(active.id),
      ])
    : [[], []];

  return (
    <div className={styles.workspace}>
      <nav className={`${styles.sidebar} ${styles.categorySidebar}`} aria-label={t("title")}>
        <h2 className={styles.sectionTitle}>{t("title")}</h2>
        {categories.map(({ id, slug, nameAr, nameEn }, index) => (
          <Link
            key={id}
            href={`/categories?category=${slug}`}
            aria-current={id === active?.id ? "page" : undefined}
          >
            <span className={styles.avatar} data-tint={index % 4} aria-hidden="true">
              {nameEn.slice(0, 2)}
            </span>
            <span>
              <bdi lang={nameAr === nameEn || slug === "hand-chain" ? "en" : "ar"}>{nameAr}</bdi>
              {nameAr.toLowerCase() !== nameEn.toLowerCase() && (
                <span className={styles.hint}>
                  <br />
                  <bdi lang="en">{nameEn}</bdi>
                </span>
              )}
            </span>
          </Link>
        ))}
      </nav>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        {query.new === "1" ? (
          <><ShellHeader title={t("createCategory")} /><CategoryForm /></>
        ) : active ? (
          <>
            <ShellHeader
              title={t("title")}
              heading={
                <div className={styles.heading}>
                  <span className={styles.eyebrow}>{t("category")}</span>
                  <h1 className={styles.title}>
                    <bdi>{active.nameAr}</bdi>
                    {active.nameAr.toLowerCase() !== active.nameEn.toLowerCase() && (
                      <span className={styles.secondaryName}>
                        {" "}
                        · <bdi lang="en">{active.nameEn}</bdi>
                      </span>
                    )}
                  </h1>
                </div>
              }
              actions={
                <>
                  {add}
                  {canReset && <button
                    className={styles.button}
                    form="category-rules-reset"
                    type="submit"
                  >
                    {t("resetDefaults")}
                  </button>}
                  <button
                    className={`${styles.button} ${styles.strong}`}
                    form="category-rules"
                    type="submit"
                  >
                    {t("save")}
                  </button>
                </>
              }
            />
            <div className={styles.rulesColumns}>
              <label className={styles.field}>
                <span>{t("nameAr")}</span>
                <input className={styles.input} dir="auto" value={active.nameAr} readOnly />
              </label>
              <label className={styles.field}>
                <span>{t("nameEn")}</span>
                <input className={styles.input} dir="ltr" value={active.nameEn} readOnly />
              </label>
            </div>
            <RuleEditor
              key={active.id}
              id={active.id}
              slug={active.slug}
              rules={rules.map(({ id, shotType, bodyPlacement, props, enabled }) => ({
                id,
                shotType,
                bodyPlacement,
                props,
                enabled,
              }))}
            />
            <section className={styles.fields} aria-labelledby="category-references">
              <div className={styles.cardHeading}>
                <h2 className={styles.sectionTitle} id="category-references">
                  {t("matched")}
                </h2>
                <Link className={categoryStyles.manage} href="/references">
                  {t("manage")}
                </Link>
              </div>
              {references.length ? (
                <div className={categoryStyles.references}>
                  {references.map(({ id, url }) => (
                    <img key={id} src={url} alt={t("referenceAlt")} loading="lazy" />
                  ))}
                </div>
              ) : (
                <p className={styles.empty}>{t("emptyReferences")}</p>
              )}
            </section>
          </>
        ) : (
          <>
            <ShellHeader title={t("title")} actions={add} />
            <p className={styles.empty}>{t("empty")}</p>
          </>
        )}
      </main>
    </div>
  );
}
