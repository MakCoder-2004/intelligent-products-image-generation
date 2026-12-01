"use client";

import { bundledFonts, canvasFontStack } from "@ipig/canvas/fonts";
import type { CanvasLayer, ShapeLayer, TextLayer } from "@ipig/canvas/schema";
import { useTranslations } from "next-intl";
import type { CanvasKit } from "./asset-types";
import styles from "./editor.module.css";

export function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className={styles.field}>
      {label}
      <input
        key={value}
        type="number"
        dir="ltr"
        defaultValue={Number(value.toFixed(3))}
        min={min}
        max={max}
        step="any"
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={(event) => {
          const number = event.currentTarget.valueAsNumber;
          if (Number.isFinite(number) && number >= min && number <= max) {
            if (number !== Number(value.toFixed(3))) onChange(number);
          } else event.currentTarget.value = String(Number(value.toFixed(3)));
        }}
      />
    </label>
  );
}

export function ColorField({
  label,
  value,
  onChange,
  palette,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  palette?: CanvasKit["palette"];
}) {
  const t = useTranslations("Canvas.content");
  const slots = ["primary", "secondary", "neutral", "accent"] as const;
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.swatches}>
        {slots.map((slot) => {
          const swatch = palette?.[slot];
          return (
            swatch && (
              <button
                key={slot}
                type="button"
                className={styles.swatch}
                style={{ backgroundColor: swatch }}
                aria-label={`${t(`palette.${slot}`)} ${swatch}`}
                aria-pressed={swatch.toLowerCase() === value.toLowerCase()}
                onClick={() => onChange(swatch)}
              />
            )
          );
        })}
        <input
          type="color"
          aria-label={label}
          value={value.slice(0, 7)}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </div>
    </div>
  );
}

export function TextProperties({
  item,
  kit,
  width,
  height,
  onText,
  update,
}: {
  item: TextLayer;
  kit: CanvasKit;
  width: number;
  height: number;
  onText: (text: string) => void;
  update: (patch: Partial<TextLayer>) => void;
}) {
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const studio = useTranslations("Canvas.studio");
  const options = [
    ...kit.fonts.map(({ key, family }) => ({ value: key, family, key })),
    ...bundledFonts.map(({ family }) => ({ value: family, family, key: undefined })),
  ];
  const value = item.fontKey ?? item.fontFamily;
  const stops = item.gradient?.stops;
  const updateStop = (index: number, patch: { offset?: number; color?: string }) => {
    if (!item.gradient) return;
    update({
      gradient: {
        ...item.gradient,
        stops: item.gradient.stops.map((stop, i) => (index === i ? { ...stop, ...patch } : stop)),
      },
    });
  };
  return (
    <>
      <label className={styles.field}>
        {t("textContent")}
        <textarea
          dir={item.direction}
          rows={3}
          maxLength={2000}
          value={item.text}
          onChange={(event) => onText(event.currentTarget.value)}
        />
      </label>
      {!item.curve.angle && !item.letterSpacing && (
        <button type="button" className={styles.button} disabled={!item.text.trim()}
          onClick={async () => {
            const { fitTextToBox } = await import("@ipig/canvas/render");
            const fontSize = fitTextToBox(item, { width, height });
            if (fontSize !== item.fontSize) update({ fontSize });
          }}>
          {studio("fitText")}
        </button>
      )}
      <label className={styles.field}>
        {c("font")}
        <select
          value={value}
          onChange={(event) => {
            const font = options.find((option) => option.value === event.currentTarget.value);
            if (font) update({ fontFamily: font.family, fontKey: font.key });
          }}
        >
          {!options.some((option) => option.value === value) && (
            <option value={value}>{item.fontFamily}</option>
          )}
          {options.map((font) => (
            <option
              key={font.value}
              value={font.value}
              style={{
                fontFamily: canvasFontStack({ fontFamily: font.family, fontKey: font.key }),
              }}
            >
              {font.key ? c("brandFont", { family: font.family }) : font.family}
            </option>
          ))}
        </select>
      </label>
      <p
        className={styles.fontPreview}
        dir={item.direction}
        style={{ fontFamily: canvasFontStack(item) }}
      >
        {c(item.direction === "rtl" ? "previewArabic" : "previewLatin")}
      </p>
      <div className={styles.fieldGrid}>
        <NumberField
          label={c("size")}
          min={1}
          max={width * 4}
          value={item.fontSize * width}
          onChange={(fontSize) => update({ fontSize: fontSize / width })}
        />
        <label className={styles.field}>
          {c("weight")}
          <select
            value={item.weight}
            onChange={(event) =>
              update({ weight: event.currentTarget.value === "bold" ? "bold" : "normal" })
            }
          >
            <option value="normal">{c("normal")}</option>
            <option value="bold">{c("bold")}</option>
          </select>
        </label>
      </div>
      <ColorField
        label={c("color")}
        value={item.color}
        onChange={(color) => update({ color })}
        palette={kit.palette}
      />
      <div className={styles.segment} role="group" aria-label={t("alignment")}>
        {(["start", "center", "end"] as const).map((align) => (
          <button
            type="button"
            key={align}
            aria-pressed={item.align === align}
            onClick={() => update({ align })}
          >
            {t(`align.${align}`)}
          </button>
        ))}
      </div>
      <details className={styles.details}>
        <summary>{c("textStyle")}</summary>
        <label className={styles.field}>
          {c("direction")}
          <select
            value={item.direction}
            onChange={(event) =>
              update({ direction: event.currentTarget.value === "rtl" ? "rtl" : "ltr" })
            }
          >
            <option value="rtl">{c("rtl")}</option>
            <option value="ltr">{c("ltr")}</option>
          </select>
        </label>
        <div className={styles.fieldGrid}>
          <NumberField
            label={c("lineHeight")}
            min={0.5}
            max={4}
            value={item.lineHeight}
            onChange={(lineHeight) => update({ lineHeight })}
          />
          <NumberField
            label={c("letterSpacing")}
            min={-width}
            max={width}
            value={item.letterSpacing * width}
            onChange={(letterSpacing) => update({ letterSpacing: letterSpacing / width })}
          />
          <NumberField
            label={c("curveAngle")}
            min={-360}
            max={360}
            value={item.curve.angle}
            onChange={(angle) => update({ curve: { ...item.curve, angle } })}
          />
          <NumberField
            label={c("curveRadius")}
            min={0.01 * width}
            max={4 * width}
            value={item.curve.radius * width}
            onChange={(radius) => update({ curve: { ...item.curve, radius: radius / width } })}
          />
        </div>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={Boolean(item.shadow)}
            onChange={(event) =>
              update({
                shadow: event.currentTarget.checked
                  ? {
                      color: "#000000",
                      opacity: 0.5,
                      blur: 0.006,
                      x: 0.003,
                      y: 0.003,
                    }
                  : null,
              })
            }
          />
          {c("shadow")}
        </label>
        {item.shadow && (
          <div className={styles.fieldGrid}>
            <ColorField
              label={c("shadowColor")}
              value={item.shadow.color}
              onChange={(color) => {
                if (item.shadow) update({ shadow: { ...item.shadow, color } });
              }}
            />
            {(["opacity", "blur", "x", "y"] as const).map((key) => {
              const shadow = item.shadow;
              if (!shadow) return null;
              const scale = key === "opacity" ? 100 : width;
              return (
                <NumberField
                  key={key}
                  label={c(`shadowFields.${key}`)}
                  min={key === "x" || key === "y" ? -scale : 0}
                  max={scale}
                  value={shadow[key] * scale}
                  onChange={(number) => update({ shadow: { ...shadow, [key]: number / scale } })}
                />
              );
            })}
          </div>
        )}
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={Boolean(item.outline)}
            onChange={(event) =>
              update({
                outline: event.currentTarget.checked ? { color: "#000000", width: 0.003 } : null,
              })
            }
          />
          {c("outline")}
        </label>
        {item.outline && (
          <div className={styles.fieldGrid}>
            <ColorField
              label={c("outlineColor")}
              value={item.outline.color}
              onChange={(color) => {
                if (item.outline) update({ outline: { ...item.outline, color } });
              }}
            />
            <NumberField
              label={c("strokeWidth")}
              min={0}
              max={width}
              value={item.outline.width * width}
              onChange={(number) => {
                if (item.outline) update({ outline: { ...item.outline, width: number / width } });
              }}
            />
          </div>
        )}
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={Boolean(stops)}
            onChange={(event) =>
              update({
                gradient: event.currentTarget.checked
                  ? {
                      angle: 0,
                      stops: [
                        { offset: 0, color: item.color },
                        { offset: 1, color: kit.palette.accent ?? "#ffffff" },
                      ],
                    }
                  : null,
              })
            }
          />
          {c("gradient")}
        </label>
        {item.gradient && (
          <>
            <NumberField
              label={c("gradientAngle")}
              min={-360}
              max={360}
              value={item.gradient.angle}
              onChange={(angle) => {
                if (item.gradient) update({ gradient: { ...item.gradient, angle } });
              }}
            />
            {item.gradient.stops.map((stop, index) => (
              <div key={index} className={styles.fieldGrid}>
                <ColorField
                  label={c("stopColor", { number: index + 1 })}
                  value={stop.color}
                  onChange={(color) => updateStop(index, { color })}
                />
                <NumberField
                  label={c("stopOffset", { number: index + 1 })}
                  min={0}
                  max={100}
                  value={stop.offset * 100}
                  onChange={(offset) => updateStop(index, { offset: offset / 100 })}
                />
                <button
                  type="button"
                  className={styles.button}
                  disabled={item.gradient!.stops.length <= 2}
                  onClick={() => {
                    if (item.gradient)
                      update({
                        gradient: {
                          ...item.gradient,
                          stops: item.gradient.stops.filter((_, i) => i !== index),
                        },
                      });
                  }}
                >
                  {c("removeStop")}
                </button>
              </div>
            ))}
            <button
              type="button"
              className={styles.button}
              disabled={item.gradient.stops.length >= 12}
              onClick={() => {
                if (item.gradient)
                  update({
                    gradient: {
                      ...item.gradient,
                      stops: [...item.gradient.stops, { offset: 0.5, color: item.color }],
                    },
                  });
              }}
            >
              {c("addStop")}
            </button>
          </>
        )}
      </details>
    </>
  );
}

export function ShapeProperties({
  item,
  kit,
  width,
  update,
}: {
  item: ShapeLayer;
  kit: CanvasKit;
  width: number;
  update: (patch: Partial<ShapeLayer>) => void;
}) {
  const c = useTranslations("Canvas.content");
  return (
    <>
      {item.shape !== "line" && (
        <ColorField
          label={c("fill")}
          value={item.color}
          onChange={(color) => update({ color })}
          palette={kit.palette}
        />
      )}
      <ColorField
        label={c("stroke")}
        value={item.stroke}
        onChange={(stroke) => update({ stroke })}
        palette={kit.palette}
      />
      <div className={styles.fieldGrid}>
        <NumberField
          label={c("strokeWidth")}
          min={0}
          max={width}
          value={item.strokeWidth * width}
          onChange={(strokeWidth) => update({ strokeWidth: strokeWidth / width })}
        />
        {(item.shape === "rectangle" || item.shape === "frame") && (
          <NumberField
            label={c("radius")}
            min={0}
            max={width}
            value={item.radius * width}
            onChange={(radius) => update({ radius: radius / width })}
          />
        )}
      </div>
      {item.shape === "frame" && (
        <label className={styles.field}>
          {c("placeholder")}
          <select
            value={item.placeholderKey ?? ""}
            onChange={(event) => update({ placeholderKey: event.currentTarget.value || undefined })}
          >
            <option value="">{c("emptyFrame")}</option>
            {kit.stickers.map((sticker) => (
              <option key={sticker.key} value={sticker.key}>
                {sticker.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

export function OpacityField({
  item,
  update,
}: {
  item: CanvasLayer;
  update: (opacity: number) => void;
}) {
  const t = useTranslations("Canvas");
  return (
    <label className={styles.field}>
      <span className={styles.fieldHeading}>
        {t("opacity")} <bdi className={styles.number}>{Math.round(item.opacity * 100)}%</bdi>
      </span>
      <input
        type="range"
        dir="ltr"
        min={0}
        max={100}
        value={Math.round(item.opacity * 100)}
        onChange={(event) => update(event.currentTarget.valueAsNumber / 100)}
      />
    </label>
  );
}
