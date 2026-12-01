"use client";

import type { ProductAttributes } from "@ipig/core";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { editProductDetails } from "../actions";
import styles from "../products.module.css";

function optionalText(value: FormDataEntryValue | null) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

type Stone = NonNullable<ProductAttributes["stones"]>[number];
const unknownAttributes: ProductAttributes = {
  metalColor: null,
  stones: null,
  style: null,
  dominantColors: null,
  description: null,
};

export function ProductEditor({
  brandId,
  productId,
  initialSku,
  initialNamesAndPrice,
  initialAttributes,
  targetOptions,
  category,
}: {
  brandId: string;
  productId: string;
  initialSku: string;
  initialNamesAndPrice: Record<"nameAr" | "nameEn" | "price", string | null>;
  initialAttributes?: ProductAttributes;
  targetOptions?: string[];
  category?: string;
}) {
  const t = useTranslations("Products");
  const flow = useTranslations("Workflow");
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [pending, startTransition] = useTransition();
  const [targetChoice, setTargetChoice] = useState("");
  const displayedAttributes = initialAttributes ?? (targetOptions ? unknownAttributes : undefined);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const resolvedTarget =
      targetChoice === "custom"
        ? optionalText(data.get("customTarget"))
        : targetChoice
          ? targetOptions?.[Number(targetChoice)]
          : undefined;
    if (targetChoice === "custom" && targetOptions && !resolvedTarget) {
      setNotice({ text: t("targetDescriptionRequired"), error: true });
      return;
    }
    const input = {
      brandId,
      productId,
      sku: data.get("sku"),
      nameAr: optionalText(data.get("nameAr")),
      nameEn: optionalText(data.get("nameEn")),
      price: optionalText(data.get("price")),
      resolvedTarget: resolvedTarget ?? undefined,
    };
    const colors = optionalText(data.get("dominantColors"));
    const stoneColors = data.getAll("stoneColor");
    const stoneCounts = data.getAll("stoneCount");
    const attributes = displayedAttributes
      ? {
          metalColor: optionalText(data.get("metalColor")),
          description: optionalText(data.get("description")),
          style: optionalText(data.get("style")),
          dominantColors:
            colors
              ?.split(/[,،\n]/)
              .map((color) => color.trim())
              .filter(Boolean) ?? null,
          stones: data.has("unknownStones")
            ? null
            : data.getAll("stoneType").map((type, i) => {
                const count = optionalText(stoneCounts[i] ?? null);
                return {
                  type: optionalText(type),
                  color: optionalText(stoneColors[i] ?? null),
                  count: count === null ? null : Number(count),
                };
              }),
        }
      : undefined;
    setNotice(undefined);
    startTransition(async () => {
      try {
        const result = await editProductDetails({ ...input, attributes });
        setNotice(
          result.error ? { text: t(result.error), error: true } : { text: t("detailsSaved") },
        );
      } catch {
        setNotice({ text: t("saveFailed"), error: true });
      }
    });
  }

  return (
    <form className={styles.detailCard} onSubmit={save} aria-labelledby="product-details">
      <h2 id="product-details">{t("detailTitle")}</h2>
      <p className={styles.hint}>{flow("product.detailsHelp")}</p>
      <label className={styles.field}>
        <span>{t("sku")}</span>
        <input
          className={styles.input}
          name="sku"
          dir="ltr"
          defaultValue={initialSku}
          required
          maxLength={200}
        />
      </label>
      {(["nameAr", "nameEn", "price"] as const).map((field) => (
        <label className={styles.field} key={field}>
          <span>{t(field)}</span>
          <input className={styles.input} name={field} dir={field === "nameAr" ? "rtl" : "ltr"}
            defaultValue={initialNamesAndPrice[field] ?? ""}
            maxLength={field === "price" ? 15 : 200}
            inputMode={field === "price" ? "decimal" : undefined} />
        </label>
      ))}
      <p>
        {t("category")}{" "}
        <bdi className={category ? styles.confirmed : styles.hint}>
          {category ?? t("notConfirmed")}
        </bdi>
      </p>
      {targetOptions && (
        <label className={styles.field}>
          <span>{t("chooseTarget")}</span>
          <select
            id="product-target"
            className={styles.input}
            value={targetChoice}
            onChange={({ target }) => setTargetChoice(target.value)}
          >
            <option value="">{t("selectTarget")}</option>
            {targetOptions.map((option, index) => (
              <option value={index} dir="auto" key={option}>
                {option}
              </option>
            ))}
            <option value="custom">{t("describeTarget")}</option>
          </select>
        </label>
      )}
      {targetOptions && targetChoice === "custom" && (
        <label className={styles.field}>
          <span>{t("targetDescription")}</span>
          <input
            className={styles.input}
            name="customTarget"
            dir="auto"
            maxLength={500}
            required
          />
        </label>
      )}
      {displayedAttributes && (
        <>
          <h3>{t("attributes")}</h3>
          {(["metalColor", "style", "dominantColors"] as const).map((field) => (
            <label className={styles.field} key={field}>
              <span>{t(field)}</span>
              <input
                className={styles.input}
                name={field}
                dir="auto"
                defaultValue={
                  field === "dominantColors"
                    ? displayedAttributes.dominantColors?.join(", ")
                    : (displayedAttributes[field] ?? "")
                }
                placeholder={t(field === "dominantColors" ? "colorsPlaceholder" : "unknown")}
                maxLength={field === "dominantColors" ? undefined : 500}
              />
            </label>
          ))}
          <label className={styles.field}>
            <span>{t("description")}</span>
            <textarea
              className={styles.input}
              name="description"
              dir="auto"
              defaultValue={displayedAttributes.description ?? ""}
              placeholder={t("unknown")}
              maxLength={500}
            />
          </label>
          <StoneFields initial={displayedAttributes.stones} />
        </>
      )}
      <div className={styles.formFooter}>
        <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={pending}>
          {t(pending ? "saving" : "save")}
        </button>
        {notice && (
          <span
            className={notice.error ? styles.error : styles.hint}
            role={notice.error ? "alert" : "status"}
          >
            {notice.text}
          </span>
        )}
      </div>
    </form>
  );
}

function StoneFields({ initial }: { initial: Stone[] | null }) {
  const t = useTranslations("Products");
  const [stones, setStones] = useState(() => (initial ?? []).map((value, id) => ({ id, value })));
  const [nextId, setNextId] = useState(stones.length);
  const [unknown, setUnknown] = useState(initial === null);
  return (
    <fieldset className={styles.stones}>
      <legend>{t("stones")}</legend>
      <label className={styles.check}>
        <input
          type="checkbox"
          name="unknownStones"
          checked={unknown}
          onChange={({ target }) => setUnknown(target.checked)}
        />
        {t("unknownStones")}
      </label>
      <div hidden={unknown}>
        {stones.map(({ id, value }, index) => (
          <fieldset className={styles.stone} key={id}>
            <legend>{t("stoneGroup", { index: index + 1 })}</legend>
            <label className={styles.field}>
              <span>{t("stoneType")}</span>
              <input
                className={styles.input}
                name="stoneType"
                dir="auto"
                defaultValue={value.type ?? ""}
                placeholder={t("unknown")}
                maxLength={500}
                disabled={unknown}
              />
            </label>
            <label className={styles.field}>
              <span>{t("stoneColor")}</span>
              <input
                className={styles.input}
                name="stoneColor"
                dir="auto"
                defaultValue={value.color ?? ""}
                placeholder={t("unknown")}
                maxLength={500}
                disabled={unknown}
              />
            </label>
            <label className={styles.field}>
              <span>{t("stoneCount")}</span>
              <input
                className={styles.input}
                name="stoneCount"
                type="number"
                dir="ltr"
                min={0}
                step={1}
                defaultValue={value.count ?? ""}
                placeholder={t("unknown")}
                disabled={unknown}
              />
            </label>
            <button
              type="button"
              className={`${styles.button} ${styles.compact}`}
              onClick={() => setStones(stones.filter((stone) => stone.id !== id))}
            >
              {t("removeStone")}
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className={`${styles.button} ${styles.compact}`}
          disabled={stones.length >= 30}
          onClick={() => {
            setStones([...stones, { id: nextId, value: { type: null, color: null, count: null } }]);
            setNextId(nextId + 1);
          }}
        >
          {t("addStone")}
        </button>
      </div>
    </fieldset>
  );
}
