import {
  listReferenceCategories,
  listReferenceLibrary,
  listReferenceShotRules,
} from "@ipig/db/reference-queries";
import { getReferenceFeedback } from "@ipig/db/feedback-queries";
import { createStorage } from "@ipig/db/storage";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { effectiveStudioProvider } from "../../../brand/studio-provider";
import { WorkflowNotice, workflowStyles } from "../../../components/workflow-notice";
import { ShellHeader } from "../shell-header";
import shell from "../shell.module.css";
import { FeedbackFlag } from "./feedback-flag";
import { ReferenceShotFilter, ReferenceUpload } from "./reference-controls";
import { ReferenceEditor } from "./reference-editor";
import styles from "./references.module.css";

export type ReferenceFilters = { category?: string | string[]; shot?: string | string[] };

function referenceHref(id: string | undefined, category: string, shot: string) {
  const filters = new URLSearchParams();
  if (category) filters.set("category", category);
  if (shot) filters.set("shot", shot);
  const query = filters.toString();
  return `/references${id ? `/${id}` : ""}${query ? `?${query}` : ""}`;
}

export async function ReferenceWorkspace({
  id,
  searchParams,
}: {
  id?: string;
  searchParams: Promise<ReferenceFilters>;
}) {
  if (id && !z.uuid().safeParse(id).success) notFound();
  const [t, flow, brandId, filters] = await Promise.all([
    getTranslations("References"),
    getTranslations("Workflow"),
    getSelectedBrandId(),
    searchParams,
  ]);
  const [library, categories, feedback, defaultProvider] = brandId
    ? // One pg client runs one query at a time.
      await withDatabase(
        async (db) =>
          [
            await listReferenceLibrary(db, brandId),
            await listReferenceCategories(db),
            (await getReferenceFeedback(db, brandId)).byReference,
            await effectiveStudioProvider(db),
          ] as const,
      )
    : ([[], [], undefined, "openai"] as const);
  const category =
    filters.category === "untagged" || categories.some(({ slug }) => slug === filters.category)
      ? String(filters.category)
      : "";
  const shots = [
    ...new Set(
      library.flatMap(({ styleRecipe }) => (styleRecipe ? [styleRecipe.recipe.shotType] : [])),
    ),
  ].sort();
  const shot = typeof filters.shot === "string" && shots.includes(filters.shot) ? filters.shot : "";
  const categoryOptions = [
    { slug: "", label: t("all"), count: library.length },
    ...categories.map(({ slug, nameAr }) => ({
      slug,
      label: nameAr,
      count: library.filter((item) => item.categories.includes(slug)).length,
    })),
    {
      slug: "untagged",
      label: t("untagged"),
      count: library.filter((item) => !item.categories.length).length,
    },
  ];
  const filtered = library.filter(
    (item) =>
      (!category ||
        (category === "untagged" ? !item.categories.length : item.categories.includes(category))) &&
      (!shot || item.styleRecipe?.recipe.shotType === shot),
  );
  const selected = id ? library.find(({ reference }) => reference.id === id) : filtered[0];
  const backHref = referenceHref(undefined, category, shot);
  if (id && !selected) redirect(backHref);

  const thumbnails = new Map<string, string>();
  let original: string | undefined;
  if (brandId && (filtered.length || selected)) {
    const storage = createStorage(brandId);
    try {
      const items = new Map(
        filtered.map(({ reference }) => [reference.id, reference.image.thumbnail.key]),
      );
      if (selected) items.set(selected.reference.id, selected.reference.image.thumbnail.key);
      await Promise.all(
        Array.from(items, async ([id, key]) => {
          thumbnails.set(id, await storage.signedUrl(key));
        }),
      );
      if (selected) original = await storage.signedUrl(selected.reference.image.key);
    } finally {
      storage.close();
    }
  }

  const nameOf = (reference: (typeof library)[number]["reference"]) =>
    reference.fileName ?? reference.image.key.split("/").at(-1) ?? t("image");
  const active = library.some(
    ({ reference }) =>
      reference.extractionJobId && ["pending", "running"].includes(reference.extractionStatus),
  );
  const rules = selected?.styleRecipe ? await withDatabase(listReferenceShotRules) : [];

  return (
    <div className={styles.workspace} data-detail={!!id}>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        <ShellHeader
          title={t("title")}
          heading={
            <div className={styles.heading}>
              <span className={styles.muted}>{t("brandScope")}</span>
              <h1 className={shell.title}>
                {t("title")} <bdi className={styles.count}>{library.length}</bdi>
              </h1>
            </div>
          }
          actions={brandId && <ReferenceUpload key={brandId} brandId={brandId} defaultProvider={defaultProvider} />}
        />
        {brandId && (
          <nav className={styles.filters} aria-label={t("filters")}>
            {categoryOptions.map(({ slug, label, count }) => (
              <Link
                className={styles.filter}
                key={slug}
                href={referenceHref(id, slug, shot)}
                aria-current={slug === category ? "true" : undefined}
              >
                <bdi>{label}</bdi> <bdi className={styles.number}>{count}</bdi>
              </Link>
            ))}
            <ReferenceShotFilter
              active={shot}
              polling={active}
              choices={["", ...shots].map((value) => ({
                shot: value,
                href: referenceHref(id, category, value),
              }))}
            />
          </nav>
        )}
        {filtered.length ? (
          <div className={styles.gallery}>
            {filtered.map(({ reference, styleRecipe, categories: tags, used }) => (
              <Link
                key={reference.id}
                href={referenceHref(reference.id, category, shot)}
                className={styles.card}
                prefetch={false}
                aria-current={reference.id === selected?.reference.id ? "true" : undefined}
              >
                <span className={styles.thumbnail}>
                  <img src={thumbnails.get(reference.id)} alt="" loading="lazy" />
                  <span className={styles.status} data-status={reference.extractionStatus}>
                    {t(`statuses.${reference.extractionStatus}`)}
                  </span>
                </span>
                <span className={styles.cardBody}>
                  <bdi className={styles.fileName} dir="ltr">
                    {nameOf(reference)}
                  </bdi>
                  <span className={styles.muted}>
                    {tags.length ? (
                      <bdi>
                        {categories
                          .filter(({ slug }) => tags.includes(slug))
                          .map(({ nameAr }) => nameAr)
                          .join(t("listSeparator"))}
                      </bdi>
                    ) : (
                      t("untagged")
                    )}
                    {" · "}
                    {t("used", { count: used })}
                  </span>
                  {styleRecipe && <bdi className={styles.muted}>{styleRecipe.recipe.shotType}</bdi>}
                  <FeedbackFlag feedback={feedback?.get(reference.id)} />
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <WorkflowNotice
            title={!brandId ? flow("brand.title") : library.length ? t("noMatches") : flow("overview.references.title")}
            detail={!brandId ? t("noBrand") : library.length ? flow("references.clearHelp") : flow("overview.references.detail")}
            action={!brandId ? <Link href="/brands?brand=new" className={workflowStyles.action}>{flow("brand.action")}</Link>
              : library.length ? <Link href="/references" className={workflowStyles.action}>{flow("clearFilters")}</Link>
                : undefined} />
        )}
      </main>
      {selected && (
        <ReferenceEditor
          key={selected.reference.id}
          referenceId={selected.reference.id}
          backHref={backHref}
          title={nameOf(selected.reference)}
          reviewFeedback={feedback?.get(selected.reference.id)}
          thumbnail={thumbnails.get(selected.reference.id)}
          original={original}
          status={selected.reference.extractionStatus}
          jobId={selected.reference.extractionJobId}
          provider={
            selected.reference.extractionProvider ?? selected.styleRecipe?.provider ?? defaultProvider
          }
          styleRecipe={
            selected.styleRecipe && {
              recipe: selected.styleRecipe.recipe,
              provider: selected.styleRecipe.provider,
              model: selected.styleRecipe.model,
              estimatedCostUsd: selected.styleRecipe.estimatedCostUsd,
            }
          }
          categories={categories.map(({ slug, nameAr }) => ({ slug, nameAr }))}
          tags={selected.categories}
          shotTypes={[
            ...new Set(rules.flatMap(({ shots }) => shots.map(({ shotType }) => shotType))),
          ].sort()}
          placements={[
            ...new Set(
              rules.flatMap(({ shots }) =>
                shots.flatMap(({ allowedBodyPlacements }) => allowedBodyPlacements ?? []),
              ),
            ),
          ].sort()}
        />
      )}
    </div>
  );
}
