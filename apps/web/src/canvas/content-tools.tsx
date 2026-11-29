"use client";

import { Circle, Frame, Minus, Square } from "lucide-react";
import { canvasFontStack } from "@ipig/canvas/fonts";
import { useLocale, useTranslations } from "next-intl";
import { useRef } from "react";
import type { CanvasKit } from "./asset-types";
import styles from "./editor.module.css";
import { presetFont, presets, shapes, type Preset } from "./presets";

export function TextInserts({
  kit,
  onText,
  onFont,
}: {
  kit: CanvasKit;
  onText: (kind: Preset | "text") => void;
  onFont: (file: File) => void;
}) {
  const locale = useLocale();
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  return (
    <>
      <button type="button" className={styles.button} onClick={() => onText("text")}>
        {t("addText")}
      </button>
      <div className={styles.presetList}>
        {presets.map((kind) => {
          const font = presetFont(kind, kit, locale === "ar" ? "rtl" : "ltr");
          return (
            <button
              key={kind}
              data-preset={kind}
              type="button"
              className={styles.preset}
              style={{ fontFamily: canvasFontStack(font) }}
              onClick={() => onText(kind)}
            >
              {kind === "priceTag" && (
                <span
                  className={styles.priceChip}
                  style={{ backgroundColor: kit.palette.accent, color: kit.palette.neutral }}
                >
                  {c("presetText.priceTag")}
                </span>
              )}
              {c(`presets.${kind}`)}
            </button>
          );
        })}
      </div>
      {kit.name && <p className={styles.muted}>{c("brandPresets", { brand: kit.name })}</p>}
      {kit.name && (
        <UploadControl label={c("uploadFont")} accept=".ttf,.otf,.woff,.woff2" onFile={onFont} />
      )}
    </>
  );
}

const shapeIcons = { rectangle: Square, circle: Circle, line: Minus, frame: Frame };

export function ElementInserts({
  kit,
  onShape,
  onLogo,
  onSticker,
  onUpload,
}: {
  kit: CanvasKit;
  onShape: (shape: (typeof shapes)[number]) => void;
  onLogo: () => void;
  onSticker: (key: string) => void;
  onUpload: (file: File) => void;
}) {
  const c = useTranslations("Canvas.content");
  return (
    <>
      <div className={styles.elementGrid}>
        {shapes.map((shape) => {
          const Icon = shapeIcons[shape];
          return (
            <button
              key={shape}
              type="button"
              className={styles.elementTile}
              onClick={() => onShape(shape)}
            >
              <Icon aria-hidden="true" />
              {c(`shapes.${shape}`)}
            </button>
          );
        })}
      </div>
      {kit.logo && (
        <button type="button" className={styles.button} onClick={onLogo}>
          {c("insertLogo")}
        </button>
      )}
      {kit.imagesAllowed && (
        <>
          <h2>{c("stickerLibrary")}</h2>
          <UploadControl label={c("uploadSticker")} accept=".png,.svg" onFile={onUpload} />
          {kit.stickers.map((sticker) => (
            <button
              type="button"
              key={sticker.key}
              className={styles.button}
              onClick={() => onSticker(sticker.key)}
            >
              <bdi>{sticker.name}</bdi>
            </button>
          ))}
        </>
      )}
    </>
  );
}

function UploadControl({
  label,
  accept,
  onFile,
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={styles.button} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        hidden
        type="file"
        aria-label={label}
        accept={accept}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}
