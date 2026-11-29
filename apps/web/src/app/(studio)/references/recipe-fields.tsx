"use client";

import { recolorSlotSchema, type StyleRecipe } from "@ipig/core";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import styles from "./references.module.css";

type Slot = NonNullable<StyleRecipe["recolorSlots"]>[number];
type Category = { slug: string; nameAr: string };
const slotKinds = recolorSlotSchema.shape.kind.options;
const slotStatuses = recolorSlotSchema.shape.status.unwrap().options;
const paletteSlots = recolorSlotSchema.shape.paletteSlot.options;

function optional(form: FormData, name: string) {
  return form.get(name)?.toString().trim() || undefined;
}

function lines(form: FormData, name: string) {
  return (
    form
      .get(name)
      ?.toString()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean) ?? []
  );
}

export function recipeFormInput(form: FormData, recipe: StyleRecipe) {
  const angle = optional(form, "angle");
  const elevation = optional(form, "elevation");
  const framing = optional(form, "framing");
  const depthOfField = optional(form, "depthOfField");
  return {
    categories: form.getAll("category"),
    recipe: {
      ...recipe,
      shotType: optional(form, "shotType"),
      pose: optional(form, "pose"),
      bodyPlacement: optional(form, "bodyPlacement"),
      surface: optional(form, "surface"),
      scene: optional(form, "scene"),
      props: lines(form, "props"),
      composition: optional(form, "composition"),
      lighting: optional(form, "lighting"),
      lightingDirection: optional(form, "lightingDirection"),
      lightingQuality: optional(form, "lightingQuality"),
      lightingTemperature: optional(form, "lightingTemperature"),
      camera:
        angle || elevation || framing || depthOfField
          ? {
              angle,
              elevationDegrees: elevation === undefined ? undefined : Number(elevation),
              framing,
              depthOfField,
            }
          : undefined,
      moodTags: lines(form, "moodTags"),
      sceneTags: lines(form, "sceneTags"),
      styleTags: lines(form, "styleTags"),
      preserveMaterials: lines(form, "preserveMaterials"),
      recolorSlots: form.getAll("slot").map((key) => ({
        kind: optional(form, `kind-${key}`),
        status: optional(form, `status-${key}`),
        surface: optional(form, `surface-${key}`),
        paletteSlot: optional(form, `palette-${key}`),
        material: optional(form, `material-${key}`),
        evidence: optional(form, `evidence-${key}`),
      })),
      hasText: form.has("hasText"),
      hasWatermark: form.has("hasWatermark"),
    },
  };
}

export function RecipeFields({
  recipe,
  categories,
  tags,
  shotTypes,
  placements,
  fieldErrors,
}: {
  recipe: StyleRecipe;
  categories: Category[];
  tags: string[];
  shotTypes: string[];
  placements: string[];
  fieldErrors?: { categories: boolean; evidence: string[] };
}) {
  const t = useTranslations("References");
  const choicesId = useId();
  const nextSlot = useRef(recipe.recolorSlots?.length ?? 0);
  const [slots, setSlots] = useState<{ key: number; slot: Slot }[]>(() =>
    (recipe.recolorSlots ?? []).map((slot, key) => ({ key, slot })),
  );
  const categoryErrorId = `${choicesId}-category-error`;
  const [selectedCategories, setSelectedCategories] = useState(tags);
  const [hasText, setHasText] = useState(recipe.hasText ?? false);
  const [hasWatermark, setHasWatermark] = useState(recipe.hasWatermark ?? false);

  const [fields, setFields] = useState(() => ({
    shotType: recipe.shotType,
    angle: recipe.camera?.angle,
    lighting: recipe.lighting,
    framing: recipe.camera?.framing,
    elevation: recipe.camera?.elevationDegrees,
    depthOfField: recipe.camera?.depthOfField,
    lightingDirection: recipe.lightingDirection,
    lightingQuality: recipe.lightingQuality,
    lightingTemperature: recipe.lightingTemperature,
    bodyPlacement: recipe.bodyPlacement,
    pose: recipe.pose,
    surface: recipe.surface,
    scene: recipe.scene,
    composition: recipe.composition,
    props: recipe.props?.join("\n"),
    moodTags: recipe.moodTags?.join("\n"),
    sceneTags: recipe.sceneTags?.join("\n"),
    styleTags: recipe.styleTags?.join("\n"),
    preserveMaterials: recipe.preserveMaterials?.join("\n"),
  }));
  const observedSurfaces = slots.filter(({ slot }) => (slot.status ?? "observed") === "observed");

  function field(name: keyof typeof fields, rows?: number) {
    const list =
      name === "shotType"
        ? `${choicesId}-shots`
        : name === "bodyPlacement"
          ? `${choicesId}-placements`
          : undefined;
    const elevation = name === "elevation";
    const required = name === "shotType" || name === "lighting" || name === "composition";
    const update = (value: string) => setFields((previous) => ({ ...previous, [name]: value }));
    return (
      <label className={styles.field} key={name}>
        <span>{t(`fields.${name}`)}</span>
        {rows ? (
          <textarea
            className={styles.input}
            dir="auto"
            name={name}
            rows={rows}
            value={fields[name] ?? ""}
            onChange={(event) => update(event.currentTarget.value)}
            required={required}
          />
        ) : (
          <input
            className={styles.input}
            dir={elevation ? "ltr" : "auto"}
            name={name}
            value={fields[name] ?? ""}
            onChange={(event) => update(event.currentTarget.value)}
            list={list}
            required={required}
            {...(elevation ? { type: "number", min: -90, max: 90, step: "any" } : {})}
          />
        )}
      </label>
    );
  }

  function updateSlot(key: number, changes: Partial<Slot>) {
    setSlots((previous) =>
      previous.map((entry) =>
        entry.key === key ? { key, slot: { ...entry.slot, ...changes } } : entry,
      ),
    );
  }

  function addSlot() {
    const key = nextSlot.current++;
    setSlots((previous) => [
      ...previous,
      {
        key,
        slot: { kind: "background", status: "uncertain", surface: "", paletteSlot: "neutral" },
      },
    ]);
  }

  return (
    <>
      <fieldset
        className={styles.fieldset}
        aria-invalid={fieldErrors?.categories || undefined}
        aria-describedby={fieldErrors?.categories ? categoryErrorId : undefined}
      >
        <legend>{t("fields.categories")}</legend>
        <div className={styles.tags}>
          {categories.map(({ slug, nameAr }) => (
            <label key={slug} className={styles.tag}>
              <input
                type="checkbox"
                name="category"
                value={slug}
                checked={selectedCategories.includes(slug)}
                onChange={(event) => {
                  const { checked } = event.currentTarget;
                  setSelectedCategories((previous) =>
                    checked
                      ? [...previous, slug]
                      : previous.filter((category) => category !== slug),
                  );
                }}
              />
              <bdi>{nameAr}</bdi>
            </label>
          ))}
        </div>
        {fieldErrors?.categories && (
          <p id={categoryErrorId} className={styles.error} role="alert">
            {t("fieldErrors.categories")}
          </p>
        )}
      </fieldset>
      <datalist id={`${choicesId}-shots`}>
        {shotTypes.map((shot) => (
          <option key={shot} value={shot} />
        ))}
      </datalist>
      <datalist id={`${choicesId}-placements`}>
        {placements.map((placement) => (
          <option key={placement} value={placement} />
        ))}
      </datalist>
      <div className={styles.pair}>
        {field("shotType")}
        {field("angle")}
        {field("lighting")}
        {field("framing")}
        {field("elevation")}
        {field("depthOfField")}
        {field("lightingDirection")}
        {field("lightingQuality")}
        {field("lightingTemperature")}
        {field("bodyPlacement")}
        {field("pose")}
        {field("surface")}
      </div>
      {observedSurfaces.length > 0 && (
        <div className={styles.field}>
          <div id={`${choicesId}-palette`}>
            {t("extractedPalette")} <span className={styles.muted}>{t("paletteHint")}</span>
          </div>
          <ul className={styles.swatches} aria-labelledby={`${choicesId}-palette`} role="list">
            {observedSurfaces.map(({ key, slot: { surface, paletteSlot } }) => (
              <li
                key={key}
                className={styles.swatch}
                data-palette={paletteSlot}
                title={t("swatchLabel", { surface, slot: t(`paletteSlots.${paletteSlot}`) })}
              />
            ))}
          </ul>
        </div>
      )}
      <fieldset className={styles.fieldset}>
        <legend>{t("fields.recolorSlots")}</legend>
        <div className={styles.slots}>
          {slots.map(({ key, slot }, index) => (
            <fieldset key={key} className={`${styles.fieldset} ${styles.slot}`}>
              <legend>{t("slot", { number: index + 1 })}</legend>
              <input type="hidden" name="slot" value={key} />
              <button
                type="button"
                className={styles.remove}
                aria-label={t("removeSlot")}
                onClick={() =>
                  setSlots((previous) => previous.filter((entry) => entry.key !== key))
                }
              >
                <X className={styles.icon} aria-hidden="true" />
              </button>
              <label className={styles.field}>
                {t("fields.slotSurface")}
                <input
                  className={styles.input}
                  name={`surface-${key}`}
                  dir="auto"
                  required
                  value={slot.surface}
                  onChange={(event) => updateSlot(key, { surface: event.currentTarget.value })}
                />
              </label>
              <div className={styles.pair}>
                <label className={styles.field}>
                  {t("fields.slotKind")}
                  <select
                    className={styles.input}
                    name={`kind-${key}`}
                    value={slot.kind}
                    onChange={(event) =>
                      updateSlot(key, { kind: slotKinds[event.currentTarget.selectedIndex] })
                    }
                  >
                    {slotKinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`slotKinds.${kind}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  {t("fields.slotStatus")}
                  <select
                    className={styles.input}
                    name={`status-${key}`}
                    value={slot.status ?? "observed"}
                    onChange={(event) =>
                      updateSlot(key, { status: slotStatuses[event.currentTarget.selectedIndex] })
                    }
                  >
                    {slotStatuses.map((status) => (
                      <option key={status} value={status}>
                        {t(`slotStatuses.${status}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  {t("fields.paletteSlot")}
                  <select
                    className={styles.input}
                    name={`palette-${key}`}
                    value={slot.paletteSlot}
                    onChange={(event) =>
                      updateSlot(key, {
                        paletteSlot: paletteSlots[event.currentTarget.selectedIndex],
                      })
                    }
                  >
                    {paletteSlots.map((palette) => (
                      <option key={palette} value={palette}>
                        {t(`paletteSlots.${palette}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  {t("fields.slotMaterial")}
                  <input
                    className={styles.input}
                    name={`material-${key}`}
                    dir="auto"
                    value={slot.material ?? ""}
                    onChange={(event) => updateSlot(key, { material: event.currentTarget.value })}
                  />
                </label>
              </div>
              <div className={styles.field}>
                <label htmlFor={`${choicesId}-evidence-${key}`}>{t("fields.slotEvidence")}</label>
                <input
                  className={styles.input}
                  id={`${choicesId}-evidence-${key}`}
                  name={`evidence-${key}`}
                  dir="auto"
                  value={slot.evidence ?? ""}
                  onChange={(event) => updateSlot(key, { evidence: event.currentTarget.value })}
                  aria-invalid={fieldErrors?.evidence.includes(String(key)) || undefined}
                  aria-describedby={
                    fieldErrors?.evidence.includes(String(key))
                      ? `${choicesId}-evidence-error-${key}`
                      : undefined
                  }
                />
                {fieldErrors?.evidence.includes(String(key)) && (
                  <p
                    id={`${choicesId}-evidence-error-${key}`}
                    className={styles.error}
                    role="alert"
                  >
                    {t("fieldErrors.evidence")}
                  </p>
                )}
              </div>
            </fieldset>
          ))}
          <button type="button" className={styles.add} onClick={addSlot}>
            <Plus className={styles.icon} aria-hidden="true" />
            {t("addSlot")}
          </button>
        </div>
      </fieldset>
      {field("moodTags", 2)}
      {field("composition", 3)}
      {field("props", 2)}
      {field("scene", 2)}
      <details className={styles.extra}>
        <summary>{t("extraDetails")}</summary>
        <div className={styles.pair}>
          {field("sceneTags", 2)}
          {field("styleTags", 2)}
          {field("preserveMaterials", 2)}
        </div>
      </details>
      <div className={styles.pair}>
        <label className={styles.check}>
          <input
            type="checkbox"
            name="hasText"
            checked={hasText}
            onChange={(event) => setHasText(event.currentTarget.checked)}
          />
          {t("fields.hasText")}
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            name="hasWatermark"
            checked={hasWatermark}
            onChange={(event) => setHasWatermark(event.currentTarget.checked)}
          />
          {t("fields.hasWatermark")}
        </label>
      </div>
    </>
  );
}
