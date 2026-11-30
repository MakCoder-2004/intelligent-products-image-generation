"use client";

import { Globe2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useState, type CSSProperties } from "react";
import { paletteSlots } from "../../../brand/profile";
import studio from "../../../brand/studio-settings.module.css";
import { buildWebsiteGuide } from "./website-guide";
import { importBrandWebsite } from "./website-import-action";
import type { WebsiteDraft, WebsiteImportState } from "./website-import-types";
import styles from "./website-import.module.css";

const initialState: WebsiteImportState = { status: "idle" };

export function WebsiteImportPanel({ onApply }: { onApply: (draft: WebsiteDraft) => void }) {
  const t = useTranslations("BrandKit.website");
  const kit = useTranslations("BrandKit");
  const [state, action, pending] = useActionState(importBrandWebsite, initialState);
  const [url, setUrl] = useState("");
  const [applied, setApplied] = useState<WebsiteDraft>();
  const draft = state.status === "ready" && !pending ? state.draft : undefined;
  const guide = draft && buildWebsiteGuide(draft, t);
  const error =
    !pending && state.status !== "idle" && state.status !== "ready" ? state.status : undefined;

  return (
    <section
      className={`${studio.card} ${styles.panel}`}
      aria-labelledby="brand-website"
      aria-busy={pending}
    >
      <div className={styles.heading}>
        <Globe2 aria-hidden="true" strokeWidth={1.8} />
        <h2 id="brand-website" className={studio.sectionTitle}>
          {t("title")}
        </h2>
      </div>
      <form action={action} className={styles.form}>
        <label className={studio.field}>
          <span>{t("url")}</span>
          <input
            className={studio.input}
            name="website"
            type="text"
            inputMode="url"
            dir="ltr"
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
            placeholder={t("placeholder")}
            autoComplete="url"
            maxLength={2048}
            required
            aria-invalid={error === "invalid"}
            aria-describedby={error ? "website-import-error" : "website-import-hint"}
          />
        </label>
        <button className={studio.button} type="submit" disabled={pending}>
          {t(pending ? "importing" : "import")}
        </button>
      </form>
      <p className={studio.hint} id="website-import-hint">
        {t("hint")}
      </p>
      {error && (
        <p className={studio.error} role="alert" id="website-import-error">
          {t(error)}
        </p>
      )}
      {draft && (
        <div className={styles.draft}>
          <div className={styles.summary}>
            {draft.logo && (
              <img
                className={styles.logo}
                src={`data:image/png;base64,${draft.logo}`}
                alt={t("logo", { name: draft.name })}
              />
            )}
            <div className={styles.identity}>
              <strong>
                <bdi>{draft.name}</bdi>
              </strong>
              <span className={studio.hint}>
                <bdi>{draft.source}</bdi>
              </span>
            </div>
          </div>
          {draft.description && (
            <p className={styles.description} dir="auto">
              {draft.description}
            </p>
          )}
          <div className={styles.signals}>
            {paletteSlots.some((slot) => draft.palette[slot]) && (
              <ul className={styles.swatches} aria-label={kit("palette")}>
                {paletteSlots.flatMap((slot) => {
                  const color = draft.palette[slot];
                  return color
                    ? [
                        <li key={slot}>
                          <span
                            aria-hidden="true"
                            className={styles.swatch}
                            style={{ "--website-color": color } as CSSProperties}
                          />
                          <span>
                            {kit(`slots.${slot}`)} <bdi>{color}</bdi>
                          </span>
                        </li>,
                      ]
                    : [];
                })}
              </ul>
            )}
            {draft.fonts.length > 0 && (
              <p className={studio.hint}>
                {t("typefaces")} <bdi>{draft.fonts.join(" · ")}</bdi>
              </p>
            )}
            {guide && guide.mood.length > 0 && (
              <p className={studio.hint}>
                {t("moodHeading")} <bdi>{guide.mood.join(" · ")}</bdi>
              </p>
            )}
          </div>
          {guide && (guide.doRules.length > 0 || guide.dontRules.length > 0) && (
            <details className={styles.guide}>
              <summary>{t("guide")}</summary>
              <div className={styles.guideBody}>
                {(
                  [
                    ["doRules", guide.doRules],
                    ["dontRules", guide.dontRules],
                  ] as const
                )
                  .filter(([, rules]) => rules.length > 0)
                  .map(([label, rules]) => (
                    <div key={label}>
                      <strong>{kit(label)}</strong>
                      <ul>
                        {rules.map((rule) => (
                          <li key={rule} dir="auto">
                            {rule}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            </details>
          )}
          <div className={styles.footer}>
            {applied === draft ? (
              <p role="status" className={studio.feedback}>
                {t("applied")}
              </p>
            ) : (
              <>
                <button
                  type="button"
                  className={`${studio.button} ${studio.strong}`}
                  onClick={() => {
                    onApply(draft);
                    setApplied(draft);
                  }}
                >
                  {t("apply")}
                </button>
                <p className={studio.hint}>{t("review")}</p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
