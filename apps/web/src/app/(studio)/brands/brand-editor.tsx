"use client";

import type { BrandProfile } from "@ipig/db";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { hexColor, paletteSlots, splitLines, type PaletteSlot } from "../../../brand/profile";
import styles from "../../../brand/studio-settings.module.css";
import shell from "../shell.module.css";
import { archiveBrandAction, saveBrand } from "./actions";
import { WebsiteImportPanel } from "./website-import-panel";
import type { WebsiteDraft } from "./website-import-types";
import websiteStyles from "./website-import.module.css";

const previewRecipes = [
  { backdrop: "neutral", floor: "secondary", plinth: undefined },
  { backdrop: "secondary", floor: "neutral", plinth: "primary" },
  { backdrop: "primary", floor: "secondary", plinth: "accent" },
] as const;

function addSuggestedLines(current: string, suggestions: string[]) {
  const existing = splitLines(current);
  const additions = [...new Set(suggestions)].filter((line) => !existing.includes(line));
  return [...existing, ...additions.slice(0, Math.max(0, 30 - existing.length))].join("\n");
}

function ArchiveButton({ id }: { id: string }) {
  const t = useTranslations("BrandKit");
  const [state, action, pending] = useActionState(archiveBrandAction.bind(null, id), "idle");
  return (
    <div>
      <button
        className={`${styles.button} ${styles.danger}`}
        type="button"
        disabled={pending}
        onClick={() => {
          if (window.confirm(t("confirmArchive"))) startTransition(() => action());
        }}
      >
        {pending ? t("archiving") : t("archive")}
      </button>
      {state !== "idle" && (
        <p className={styles.error} role="alert">
          {t(state === "unavailable" ? "unavailable" : "archiveFailed")}
        </p>
      )}
    </div>
  );
}

export function BrandEditor({
  id,
  profile,
  header,
  assets,
}: {
  id: string | null;
  profile?: BrandProfile;
  header: ReactNode;
  assets?: ReactNode;
}) {
  const t = useTranslations("BrandKit");
  const [state, action, pending] = useActionState(saveBrand.bind(null, id), "idle");
  const [name, setName] = useState(profile?.name ?? "");
  const [palette, setPalette] = useState(profile?.palette ?? {});
  const [mood, setMood] = useState(profile?.moodWords?.join("\n") ?? "");
  const [doRules, setDoRules] = useState(profile?.doRules?.join("\n") ?? "");
  const [dontRules, setDontRules] = useState(profile?.dontRules?.join("\n") ?? "");
  const [websiteLogo, setWebsiteLogo] = useState<string>();

  function applyWebsiteDraft(draft: WebsiteDraft) {
    if (!name.trim()) setName(draft.name);
    setPalette((current) => ({ ...draft.palette, ...Object.fromEntries(Object.entries(current).filter(([, color]) => color.trim())) }));
    setWebsiteLogo(draft.logo);
    const moods = draft.mood.map((word) => t(`website.moods.${word}`));
    setMood((current) => addSuggestedLines(current, moods));
    const paletteDetected = Object.keys(draft.palette).length > 0;
    setDoRules((current) => addSuggestedLines(current, [
      ...(paletteDetected ? [t("website.rules.palette")] : []),
      ...(moods.length ? [t("website.rules.mood")] : []),
      ...(draft.fonts.length ? [t("website.rules.type", { fonts: draft.fonts.join(", ") })].map((rule) => rule.slice(0, 250)) : []),
      ...(draft.logo ? [t("website.rules.logo")] : []),
    ]));
    setDontRules((current) => addSuggestedLines(current, [
      ...(paletteDetected ? [t("website.rules.preserve")] : []),
      ...(draft.logo || draft.fonts.length ? [t("website.rules.render")] : []),
    ]));
  }

  const previewColor = (slot: PaletteSlot) => {
    const value = palette[slot]?.trim();
    return value && hexColor.test(value) ? value.toUpperCase() : undefined;
  };
  const initial = Array.from(name.trim())[0]?.toUpperCase();

  return (
    <>
      <main className={`${shell.main} ${styles.main}`} id="main-content" tabIndex={-1}>
        {header}
        {id === null && <WebsiteImportPanel onApply={applyWebsiteDraft} />}
        <form
          id="brand-profile"
          action={action}
          className={styles.fields}
          onSubmit={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          {websiteLogo && <input type="hidden" name="websiteLogo" value={websiteLogo} />}
          {pending && (
            <p role="status" className={styles.status}>
              {t("saving")}
            </p>
          )}
          {state !== "idle" && !pending && (
            <p
              className={state === "saved" ? styles.feedback : styles.error}
              role={state === "saved" ? "status" : "alert"}
            >
              {t(state === "failed" ? "saveFailed" : state)}
            </p>
          )}
          <label className={styles.field}>
            <span>{t("name")}</span>
            <input
              className={styles.input}
              name="name"
              required
              maxLength={100}
              value={name}
              dir="auto"
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </label>
          <section className={styles.card} aria-labelledby="brand-palette">
            <div className={styles.cardHeading}>
              <h2 id="brand-palette" className={styles.sectionTitle}>
                {t("palette")}
              </h2>
              <span className={styles.hint}>{t("paletteHint")}</span>
            </div>
            <div className={styles.palette}>
              {paletteSlots.map((slot) => (
                <label key={slot} className={styles.swatch}>
                  <span
                    className={styles.swatchColor}
                    style={{ "--slot-color": previewColor(slot) } as CSSProperties}
                    aria-hidden="true"
                  />
                  <span className={styles.field}>
                    <span>{t(`slots.${slot}`)}</span>
                    <input
                      className={styles.input}
                      dir="ltr"
                      name={slot}
                      value={palette[slot] ?? ""}
                      pattern="#[0-9A-Fa-f]{6}"
                      maxLength={7}
                      placeholder={t("hexPlaceholder")}
                      onChange={(event) =>
                        setPalette({ ...palette, [slot]: event.currentTarget.value })
                      }
                    />
                  </span>
                </label>
              ))}
            </div>
          </section>
        </form>
        <div className={styles.columns}>
          {assets ?? (
            <section className={styles.card}>
              <h2 className={styles.sectionTitle}>{t("assets")}</h2>
              {websiteLogo ? (
                <div className={websiteStyles.summary}>
                  <img className={websiteStyles.logo} src={`data:image/png;base64,${websiteLogo}`} alt={t("website.stagedLogo")} />
                  <button className={styles.button} type="button" onClick={() => setWebsiteLogo(undefined)}>{t("website.removeLogo")}</button>
                </div>
              ) : <p className={styles.empty}>{t("saveBeforeAssets")}</p>}
            </section>
          )}
          <section className={styles.card} aria-labelledby="brand-mood">
            <h2 id="brand-mood" className={styles.sectionTitle}>
              {t("moodAndRules")}
            </h2>
            {splitLines(mood).length > 0 && (
              <div className={styles.chips} aria-hidden="true">
                {splitLines(mood).map((word, index) => (
                  <span className={styles.chip} key={index} dir="auto">
                    {word}
                  </span>
                ))}
              </div>
            )}
            <label className={styles.field}>
              <span>{t("mood")}</span>
              <textarea
                className={styles.input}
                form="brand-profile"
                name="moodWords"
                rows={3}
                maxLength={10000}
                value={mood}
                dir="auto"
                onChange={(event) => setMood(event.currentTarget.value)}
              />
            </label>
            <div className={styles.rulesColumns}>
              <label className={`${styles.field} ${styles.do}`}>
                <span>{t("doRules")}</span>
                <textarea
                  className={styles.input}
                  form="brand-profile"
                  name="doRules"
                  rows={4}
                  maxLength={10000}
                  value={doRules}
                  dir="auto"
                  onChange={(event) => setDoRules(event.currentTarget.value)}
                />
              </label>
              <label className={`${styles.field} ${styles.dont}`}>
                <span>{t("dontRules")}</span>
                <textarea
                  className={styles.input}
                  form="brand-profile"
                  name="dontRules"
                  rows={4}
                  maxLength={10000}
                  value={dontRules}
                  dir="auto"
                  onChange={(event) => setDontRules(event.currentTarget.value)}
                />
              </label>
            </div>
            <span className={styles.hint}>{t("lineHint")}</span>
          </section>
        </div>
        {id && <ArchiveButton id={id} />}
      </main>
      <aside className={styles.preview} aria-labelledby="brand-preview">
        <h2 id="brand-preview" className={styles.sectionTitle}>
          {t("preview")}
        </h2>
        <div className={styles.previewScenes}>
          {previewRecipes.map(({ backdrop, floor, plinth }, index) => (
            <div
              key={backdrop}
              className={styles.scene}
              style={
                {
                  "--scene-backdrop": previewColor(backdrop),
                  "--scene-floor": previewColor(floor),
                  "--scene-plinth": plinth && previewColor(plinth),
                  "--scene-accent": previewColor("accent"),
                } as CSSProperties
              }
            >
              <div
                className={styles.sceneArt}
                role="img"
                aria-label={t("previewScene", {
                  backdrop: t(`slots.${backdrop}`),
                  floor: t(`slots.${floor}`),
                  plinth: plinth ? t(`slots.${plinth}`) : t("studioColor"),
                })}
              >
                <span className={styles.scenePlinth} />
                <span className={styles.sceneRing} />
              </div>
              {index === 0 && (
                <>
                  <span className={styles.sceneHeadline}>{t("previewHeadline")}</span>
                  {initial && (
                    <span className={styles.sceneMark}>
                      <bdi>{initial}</bdi>
                    </span>
                  )}
                  <span className={styles.scenePrice}>{t("previewPrice")}</span>
                </>
              )}
            </div>
          ))}
        </div>
        <div className={styles.hint}>{t("previewHint")}</div>
      </aside>
    </>
  );
}
