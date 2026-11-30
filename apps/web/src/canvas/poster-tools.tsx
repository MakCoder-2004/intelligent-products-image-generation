"use client";

import { canvasFontStack } from "@ipig/canvas/fonts";
import type { CanvasSize } from "@ipig/canvas/schema";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CanvasKit } from "./asset-types";
import type { PosterPhoto } from "./poster-photo";
import styles from "./editor.module.css";
import { ornamentPieces, ornaments, posterLayouts, posterSections, type Ornament, type PosterLayout, type PosterPiece } from "./poster-layouts";
import { presetFont } from "./presets";

function Pieces({
  pieces, size, direction = "ltr", kit,
}: {
  pieces: PosterPiece[];
  size: CanvasSize;
  direction?: "ltr" | "rtl";
  kit?: CanvasKit;
}) {
  return pieces.map((piece, index) => {
    const x = piece.x * size.width;
    const y = piece.y * size.height;
    const width = piece.width * size.width;
    const height = piece.height * size.height;
    if (piece.type === "shape") {
      return <rect key={index} x={x} y={y} width={width} height={height} fill={piece.color}
        rx={(piece.radius ?? 0) * size.width}
        transform={piece.rotation ? `rotate(${piece.rotation} ${x} ${y})` : undefined} />;
    }
    const fontSize = piece.fontSize * size.width;
    const align = piece.align === "center" ? width / 2 : direction === "ltr" ? 0 : width;
    const font = kit && presetFont(piece.role === "heading" ? "heading" : "body", kit, direction);
    return <svg key={index} x={x} y={y} width={width} height={height} overflow="hidden">
      <text
        x={align} y={fontSize * 0.92} fontSize={fontSize} fill={piece.color}
        direction={direction} textAnchor={piece.align === "center" ? "middle" : "start"}
        fontFamily={font ? canvasFontStack(font) : undefined}
      >{piece.text}</text>
    </svg>;
  });
}

export function PosterGallery({
  size, kit, photo, sample, copy, palette, onApply,
}: {
  size: CanvasSize;
  kit: CanvasKit;
  photo: string;
  sample?: PosterPhoto;
  copy: Parameters<typeof posterSections>[3];
  palette: Parameters<typeof posterSections>[2];
  onApply: (layout: PosterLayout) => void;
}) {
  const t = useTranslations("Canvas.studio");
  return (
    <>
      <p className={styles.muted}>{t("layoutsHelp")}</p>
      <div className={styles.posterGallery}>
        {posterLayouts.map((layout) => (
          <button key={layout} type="button" className={styles.posterCard} onClick={() => onApply(layout)}>
            <svg className={styles.posterThumbnail} viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true">
              <image href={photo} width={size.width} height={size.height} preserveAspectRatio="xMidYMid slice" />
              <Pieces pieces={posterSections(layout, size, palette, copy, sample).flatMap(({ pieces }) => pieces)}
                size={size} direction={copy.direction} kit={kit} />
            </svg>
            <span className={styles.posterDescription}>
              <strong>{t(`layouts.${layout}.name`)}</strong>
              <span>{t(`layouts.${layout}.detail`)}</span>
            </span>
            <Plus className={styles.posterAdd} aria-hidden="true" />
          </button>
        ))}
      </div>
    </>
  );
}

export function OrnamentGallery({ onInsert }: { onInsert: (kind: Ornament) => void }) {
  const t = useTranslations("Canvas.studio");
  const preview = { width: 160, height: 100 };
  return (
    <section className={styles.controls}>
      <h2>{t("ornamentsTitle")}</h2>
      <div className={styles.elementGrid}>
        {ornaments.map((kind) => (
          <button key={kind} type="button" className={styles.ornamentTile} onClick={() => onInsert(kind)}>
            <svg viewBox="0 0 56 44" aria-hidden="true">
              <g transform="translate(11 11)">
                <Pieces pieces={ornamentPieces(kind, preview, "currentColor")} size={preview} />
              </g>
            </svg>
            {t(`ornaments.${kind}`)}
          </button>
        ))}
      </div>
    </section>
  );
}
