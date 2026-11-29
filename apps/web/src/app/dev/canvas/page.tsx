import { imageKeySchema } from "@ipig/canvas/schema";
import { objectKey } from "@ipig/db/storage";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { CanvasSamples } from "../../../canvas/canvas-samples";
import { canvasOpenHref } from "../../../canvas/open-link";
import styles from "../../../canvas/editor.module.css";

const devBrandId = "f48aacec-cc0e-4c46-9ab6-e24f9667eab4";

export default async function DevCanvasPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; key?: string | string[] }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const [t, { id, key }] = await Promise.all([getTranslations("Canvas.dev"), searchParams]);
  const uploadId = z.uuidv4().safeParse(id);
  const stored = imageKeySchema.safeParse(key);
  const storedKey = stored.success
    ? stored.data
    : uploadId.success
      ? objectKey(devBrandId, "dev-storage", uploadId.data, "original")
      : undefined;

  return (
    <main className={styles.dev}>
      <h1>{t("title")}</h1>
      <section>
        <h2>{t("gallery")}</h2>
        <p>
          <a href="/dev/storage">{t("upload")}</a> {t("uploadHelp")}
        </p>
        <form action="/dev/canvas">
          <label>
            {t("uploadId")}{" "}
            <input name="id" dir="ltr" defaultValue={typeof id === "string" ? id : ""} />
          </label>
          <label>
            {t("storedKey")}{" "}
            <input name="key" dir="ltr" defaultValue={typeof key === "string" ? key : ""} />
          </label>
          <button className={styles.button} type="submit">
            {t("findImage")}
          </button>
        </form>
        {((id && !uploadId.success) || (key && !stored.success)) && (
          <p role="alert">{t("invalidImage")}</p>
        )}
        {storedKey && (
          <p className={styles.devGallery}>
            <a className={styles.button} href={canvasOpenHref(storedKey, { from: "dev" })}>
              {t("openEditor")}
            </a>
            <a className={styles.button} href={canvasOpenHref(storedKey, { from: "review" })}>
              {t("openReview")}
            </a>
            <a className={styles.button} href={canvasOpenHref(storedKey, { from: "batch" })}>
              {t("openBatch")}
            </a>
          </p>
        )}
      </section>
      <section>
        <h2>{t("renderSamples")}</h2>
        <CanvasSamples />
      </section>
    </main>
  );
}
