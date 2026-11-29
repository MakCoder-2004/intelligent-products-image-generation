"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import styles from "../../../brand/studio-settings.module.css";
import { uploadBrandAsset } from "./actions";
import type { BrandAsset } from "./asset-urls";
import { maxAssetBytes } from "./asset-files-shared";

function FontPreview({ font }: { font: BrandAsset & { family: string } }) {
  const t = useTranslations("BrandKit");
  const [loaded, setLoaded] = useState<string | false>();

  useEffect(() => {
    const family = `brand-preview-${crypto.randomUUID()}`;
    const face = new FontFace(family, `url(${JSON.stringify(font.url)})`);
    let active = true;

    face
      .load()
      .then(() => {
        if (!active) return;
        document.fonts.add(face);
        setLoaded(family);
      })
      .catch(() => {
        if (active) setLoaded(false);
      });

    return () => {
      active = false;
      document.fonts.delete(face);
    };
  }, [font.url]);

  return (
    <div className={styles.fields}>
      <span>
        <bdi>{font.family}</bdi> · <bdi>{font.name}</bdi>
      </span>
      <div className={styles.rulesColumns}>
        <div className={styles.fontSample}>
          <span className={styles.hint}>{t("latinLabel")}</span>
          <strong lang="en" dir="ltr" style={{ fontFamily: loaded || undefined }}>
            {t("latinSample")}
          </strong>
        </div>
        <div className={styles.fontSample}>
          <span className={styles.hint}>{t("arabicLabel")}</span>
          <strong lang="ar" dir="rtl" style={{ fontFamily: loaded || undefined }}>
            {t("arabicSample")}
          </strong>
        </div>
      </div>
      {loaded === undefined && (
        <p className={styles.status} role="status">
          {t("loadingFont")}
        </p>
      )}
      {loaded === false && (
        <p className={styles.error} role="alert">
          {t("fontPreviewError")}
        </p>
      )}
    </div>
  );
}

function AssetUpload({ id, kind }: { id: string; kind: "logo" | "font" }) {
  const t = useTranslations("BrandKit");
  const [state, action, pending] = useActionState(uploadBrandAsset.bind(null, id, kind), "idle");
  const [tooLarge, setTooLarge] = useState(false);
  return (
    <form
      action={action}
      className={styles.fields}
      onSubmit={(event) => {
        if (tooLarge) event.preventDefault();
      }}
    >
      <label className={styles.field}>
        <span>{t(kind === "logo" ? "logoFile" : "fontFile")}</span>
        <input
          className={styles.fileInput}
          name="asset"
          type="file"
          required
          accept={kind === "logo" ? ".svg,.png" : ".ttf,.otf,.woff,.woff2"}
          onChange={(event) =>
            setTooLarge((event.currentTarget.files?.[0]?.size ?? 0) > maxAssetBytes)
          }
        />
      </label>
      <div className={styles.toolbar}>
        <button className={styles.button} type="submit" disabled={pending || tooLarge}>
          {pending ? t("uploading") : t(kind === "logo" ? "uploadLogo" : "uploadFont")}
        </button>
        <span className={styles.hint}>{t(kind === "logo" ? "logoFormats" : "fontFormats")}</span>
      </div>
      {(tooLarge || state !== "idle") && (
        <p
          className={!tooLarge && state === "saved" ? styles.feedback : styles.error}
          role={!tooLarge && state === "saved" ? "status" : "alert"}
        >
          {tooLarge || state === "invalid"
            ? t("invalidAsset")
            : t(
                state === "unavailable"
                  ? "unavailable"
                  : state === "saved"
                    ? "assetSaved"
                    : "uploadFailed",
              )}
        </p>
      )}
    </form>
  );
}

export function BrandAssets({
  id,
  logo,
  fonts,
}: {
  id: string;
  logo: BrandAsset | null;
  fonts: (BrandAsset & { family: string })[];
}) {
  const t = useTranslations("BrandKit");
  return (
    <section className={styles.card} aria-labelledby="brand-assets">
      <h2 id="brand-assets" className={styles.sectionTitle}>
        {t("assets")}
      </h2>
      {logo ? (
        <div className={styles.logoRow}>
          <img className={styles.logoImage} src={logo.url} alt={t("logoAlt")} />
          <div>
            <bdi>{logo.name}</bdi>
            <div className={styles.hint}>{t("logoHint")}</div>
          </div>
        </div>
      ) : (
        <p className={styles.empty}>{t("noLogo")}</p>
      )}
      <AssetUpload id={id} kind="logo" />
      {fonts.length ? (
        fonts.map((font) => <FontPreview key={font.url} font={font} />)
      ) : (
        <p className={styles.empty}>{t("noFonts")}</p>
      )}
      <AssetUpload id={id} kind="font" />
    </section>
  );
}
