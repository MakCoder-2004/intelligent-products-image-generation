"use client";

import type { CanvasLayer, ImageAdjustments } from "@ipig/canvas/schema";
import type { CanvasProvenance } from "@ipig/db/canvas-queries";
import {
  Contrast,
  Diamond,
  Grid2X2,
  Image as ImageIcon,
  LockKeyhole,
  Maximize2,
  Sparkle,
  Sparkles,
  Type,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import styles from "./editor.module.css";

const tools = [
  ["templates", Grid2X2],
  ["text", Type],
  ["elements", Diamond],
  ["adjust", Contrast],
  ["effects", Sparkle],
  ["ai", Sparkles],
  ["resize", Maximize2],
] as const;
export type Tool = (typeof tools)[number][0];
export type Approval = "approved" | "rejected" | "pending";

export function ToolPanel({
  tool,
  onTool,
  adjustments,
  onAdjust,
  onReset,
  onAdd,
  ready,
  disabled,
}: {
  tool: Tool;
  onTool: (tool: Tool) => void;
  adjustments: ImageAdjustments;
  onAdjust: (key: keyof ImageAdjustments, value: number) => void;
  onReset: () => void;
  onAdd: (kind: "text" | "shape") => void;
  ready: boolean;
  disabled: boolean;
}) {
  const t = useTranslations("Canvas");
  return (
    <>
      <nav className={styles.toolRail} aria-label={t("toolRail")}>
        {tools.map(([id, Icon]) => (
          <button
            key={id}
            type="button"
            className={styles.tool}
            aria-pressed={tool === id}
            disabled={!ready}
            onClick={() => onTool(id)}
          >
            <Icon aria-hidden="true" strokeWidth={1.8} />
            <span>{t(`tools.${id}`)}</span>
          </button>
        ))}
      </nav>
      <aside className={styles.toolPanel} aria-label={t("toolPanel")}>
        <h2>{t(`toolTitles.${tool}`)}</h2>
        {tool === "adjust" && (
          <>
            {(Object.keys(adjustments) as (keyof ImageAdjustments)[]).map((key) => (
              <label key={key} className={styles.field}>
                <span className={styles.fieldHeading}>
                  {t(`adjustments.${key}`)} <bdi className={styles.number}>{adjustments[key]}</bdi>
                </span>
                <input
                  type="range"
                  dir="ltr"
                  min={key === "vignette" ? 0 : -100}
                  max={100}
                  value={adjustments[key]}
                  disabled={disabled}
                  onChange={(event) => onAdjust(key, event.currentTarget.valueAsNumber)}
                />
              </label>
            ))}
            <button type="button" className={styles.button} disabled={disabled} onClick={onReset}>
              {t("resetAdjustments")}
            </button>
          </>
        )}
        {tool === "text" && (
          <button
            type="button"
            className={styles.button}
            disabled={disabled}
            onClick={() => onAdd("text")}
          >
            {t("addText")}
          </button>
        )}
        {tool === "elements" && (
          <button
            type="button"
            className={styles.button}
            disabled={disabled}
            onClick={() => onAdd("shape")}
          >
            {t("addShape")}
          </button>
        )}
        {tool !== "adjust" && tool !== "text" && tool !== "elements" && (
          <p className={styles.muted}>{t("toolUnavailable")}</p>
        )}
      </aside>
    </>
  );
}

export function CanvasInspector({
  layers,
  selected,
  onSelect,
  onOpacity,
  onText,
  onAlign,
  provenance,
  approval,
  disabled,
}: {
  layers: CanvasLayer[];
  selected: ReadonlySet<string>;
  onSelect: (id: string, extend: boolean) => void;
  onOpacity: (id: string, value: number) => void;
  onText: (id: string, text: string) => void;
  onAlign: (id: string, align: "start" | "center" | "end") => void;
  provenance?: CanvasProvenance;
  approval?: Approval;
  disabled: boolean;
}) {
  const t = useTranslations("Canvas");
  const format = useFormatter();
  const item = selected.size === 1 ? layers.find((layer) => selected.has(layer.id)) : undefined;

  return (
    <aside className={styles.inspector} aria-label={t("inspector")}>
      <section className={styles.panel}>
        <h2>{item ? t(`layerTypes.${item.type}`) : t("properties")}</h2>
        {item ? (
          <>
            {item.type === "text" && (
              <>
                <label className={styles.field}>
                  {t("textContent")}
                  <textarea
                    dir="auto"
                    rows={2}
                    maxLength={2000}
                    value={item.text}
                    disabled={disabled}
                    onChange={(event) => onText(item.id, event.currentTarget.value)}
                  />
                </label>
                <div className={styles.segment} role="group" aria-label={t("alignment")}>
                  {(["start", "center", "end"] as const).map((align) => (
                    <button
                      type="button"
                      key={align}
                      aria-pressed={item.align === align}
                      disabled={disabled}
                      onClick={() => onAlign(item.id, align)}
                    >
                      {t(`align.${align}`)}
                    </button>
                  ))}
                </div>
              </>
            )}
            <label className={styles.field}>
              <span className={styles.fieldHeading}>
                {t("opacity")}{" "}
                <bdi className={styles.number}>
                  {format.number(item.opacity, { style: "percent" })}
                </bdi>
              </span>
              <input
                type="range"
                dir="ltr"
                min={0}
                max={100}
                value={Math.round(item.opacity * 100)}
                disabled={disabled}
                onChange={(event) => onOpacity(item.id, event.currentTarget.valueAsNumber / 100)}
              />
            </label>
          </>
        ) : (
          <p className={styles.muted}>{t(selected.size > 1 ? "multipleLayers" : "selectLayer")}</p>
        )}
      </section>
      <section className={styles.layerPanel}>
        <h2>{t("layers")}</h2>
        {[...layers].reverse().map((layer) => (
          <button
            type="button"
            className={styles.layer}
            key={layer.id}
            aria-pressed={selected.has(layer.id)}
            disabled={disabled || layer.locked || !layer.visible}
            onClick={(event) => onSelect(layer.id, event.shiftKey)}
          >
            <span className={styles.layerIcon}>
              {layer.type === "text" ? <Type aria-hidden="true" /> : <Diamond aria-hidden="true" />}
            </span>
            <bdi className={styles.layerName}>
              {layer.name || (layer.type === "text" && layer.text) || t(`layerTypes.${layer.type}`)}
            </bdi>
            <span className={styles.layerMeta}>
              {t(layer.locked ? "locked" : !layer.visible ? "hidden" : `layerTypes.${layer.type}`)}
            </span>
          </button>
        ))}
        <div className={styles.layer}>
          <span className={styles.layerIcon}>
            <ImageIcon aria-hidden="true" />
          </span>
          <span className={styles.layerName}>
            {t(provenance ? "generatedImage" : "originalImage")}
          </span>
          <span className={styles.layerMeta}>
            <LockKeyhole aria-hidden="true" />
            {t("locked")}
          </span>
        </div>
      </section>
      {provenance && (
        <section className={styles.panel}>
          <h2>{t("provenance")}</h2>
          <div className={styles.badges}>
            <span className={styles.provider} data-provider={provenance.provider}>
              {t(`providers.${provenance.provider}`)}
            </span>
            {approval && (
              <span className={styles.provider} data-approval={approval}>
                {t(`approval.${approval}`)}
              </span>
            )}
          </div>
          <dl className={styles.metadata}>
            {provenance.model && (
              <>
                <dt>{t("model")}</dt>
                <dd>
                  <bdi>{provenance.model}</bdi>
                </dd>
              </>
            )}
            {provenance.estimatedCostUsd !== undefined && (
              <>
                <dt>{t("estimatedCost")}</dt>
                <dd>
                  <bdi dir="ltr" className={styles.number}>
                    {format.number(provenance.estimatedCostUsd, {
                      style: "currency",
                      currency: "USD",
                      maximumFractionDigits: 4,
                    })}
                  </bdi>
                </dd>
              </>
            )}
            {provenance.attempts !== undefined && (
              <>
                <dt>{t("attempts")}</dt>
                <dd className={styles.number}>{format.number(provenance.attempts)}</dd>
              </>
            )}
            {provenance.qc && (
              <>
                <dt>{t("qualityCheck")}</dt>
                <dd>
                  {t(`qc.${provenance.qc.status}`)}{" "}
                  {provenance.qc.score !== undefined && (
                    <bdi className={styles.number}>{format.number(provenance.qc.score)}</bdi>
                  )}
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
    </aside>
  );
}
