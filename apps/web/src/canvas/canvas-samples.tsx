"use client";

import { bundledFontUrl } from "@ipig/canvas/fonts";
import {
  canvasSamples,
  sampleFontFile,
  sampleFontKey,
  sampleSourcePng,
  sampleSticker,
  sampleStickerKey,
} from "@ipig/canvas/samples";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import styles from "./editor.module.css";

const SampleSurface = dynamic(
  () => import("./canvas-surface").then((module) => module.SampleSurface),
  { ssr: false },
);
const ids = ["arabic-text", "adjustments-and-blend", "canvas-content"] as const;

export function CanvasSamples() {
  const t = useTranslations("Canvas.dev");
  return (
    <div className={styles.devSamples}>
      {ids.map((id) => (
        <figure key={id}>
          <figcaption>{t(id)}</figcaption>
          <SampleSurface
            document={canvasSamples[id]}
            sources={{
              [canvasSamples[id].baseImage.key]: `data:image/png;base64,${sampleSourcePng}`,
              [sampleStickerKey]: `data:image/svg+xml,${encodeURIComponent(sampleSticker(281))}`,
            }}
            fontSources={{ [sampleFontKey]: bundledFontUrl(sampleFontFile) }}
            fileName={`${id}.png`}
          />
        </figure>
      ))}
    </div>
  );
}
