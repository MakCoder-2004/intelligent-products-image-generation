"use client";

import { bundledFontUrl } from "@ipig/canvas/fonts";
import { neutralAdjustments, type ImageAdjustments } from "@ipig/canvas/schema";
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

const sceneLabels = [
  "arabic-text",
  "adjustments-and-blend",
  "canvas-content",
  "base-transforms",
  "light-effects",
  "square-reflow",
  "story-reflow",
  "template-full-resolution",
] as const;

export function CanvasSamples() {
  const t = useTranslations("Canvas.dev");
  const adjustments = useTranslations("Canvas.adjustments");
  const filters = Object.keys(neutralAdjustments) as (keyof ImageAdjustments)[];
  const labels = new Map<string, string>([
    ...sceneLabels.map((id) => [id, t(id)] as const),
    ...filters.map((id) => [`adjustment-${id}`, adjustments(id)] as const),
  ]);
  return (
    <div className={styles.devSamples}>
      {Object.entries(canvasSamples).map(([id, document]) => (
        <figure key={id}>
          <figcaption>{labels.get(id)}</figcaption>
          <SampleSurface
            document={document}
            sources={{
              [document.baseImage.key]: `data:image/png;base64,${sampleSourcePng}`,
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
