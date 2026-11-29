"use client";

import { canvasSamples, sampleSourcePng } from "@ipig/canvas/samples";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import styles from "./editor.module.css";

const SampleSurface = dynamic(
  () => import("./canvas-surface").then((module) => module.SampleSurface),
  { ssr: false },
);
const ids = ["arabic-text", "adjustments-and-blend"] as const;

export function CanvasSamples() {
  const t = useTranslations("Canvas.dev");
  return (
    <div className={styles.devSamples}>
      {ids.map((id) => (
        <figure key={id}>
          <figcaption>{t(id)}</figcaption>
          <SampleSurface
            document={canvasSamples[id]}
            source={`data:image/png;base64,${sampleSourcePng}`}
            fileName={`${id}.png`}
          />
        </figure>
      ))}
    </div>
  );
}
