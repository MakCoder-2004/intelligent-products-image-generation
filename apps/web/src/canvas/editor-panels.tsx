"use client";

import type { CanvasLayer, ImageAdjustments, ShapeLayer, TextLayer } from "@ipig/canvas/schema";
import type { CanvasProvenance } from "@ipig/db/canvas-queries";
import { Contrast, Diamond, Grid2X2, LayoutTemplate, Maximize2, Sparkle, Sparkles, Type } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ProviderBadge } from "../components/provider-badge";
import type { CanvasKit } from "./asset-types";
import { LayerPanel } from "./layer-panel";
import { EffectBlend } from "./image-tools";
import { ColorField, NumberField, OpacityField, ShapeProperties, TextProperties } from "./layer-properties";
import styles from "./editor.module.css";

const tools = [
  ["layouts", LayoutTemplate],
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
  children,
  ready,
  disabled,
}: {
  tool: Tool;
  onTool: (tool: Tool) => void;
  adjustments: ImageAdjustments;
  onAdjust: (key: keyof ImageAdjustments, value: number) => void;
  onReset: () => void;
  children: ReactNode;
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
        <fieldset disabled={disabled} className={styles.controls}>
          {children}
        </fieldset>
      </aside>
    </>
  );
}

export function CanvasInspector({
  layers,
  selected,
  item,
  kit,
  width,
  height,
  nested,
  layerControls,
  onSelect,
  onReorder,
  onAccess,
  onUpdate,
  onText,
  provenance,
  approval,
  disabled,
}: {
  layers: CanvasLayer[];
  selected: ReadonlySet<string>;
  item?: CanvasLayer;
  kit: CanvasKit;
  width: number;
  height: number;
  nested: boolean;
  layerControls: ReactNode;
  onSelect: (id: string, extend?: boolean) => void;
  onReorder: (id: string, target: string) => void;
  onAccess: (id: string, patch: { locked?: boolean; hidden?: boolean; visible?: boolean }) => void;
  onUpdate: (id: string, update: (layer: CanvasLayer) => CanvasLayer) => void;
  onText: (id: string, text: string) => void;
  provenance?: CanvasProvenance;
  approval?: Approval;
  disabled: boolean;
}) {
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const studio = useTranslations("Canvas.studio");
  const format = useFormatter();
  const ornament = item?.type === "group" && item.children.every((child) => child.type === "shape")
    ? item.children[0] : undefined;

  return (
    <aside className={styles.inspector} aria-label={t("inspector")}>
      <LayerPanel
        layers={layers}
        selected={selected}
        onSelect={onSelect}
        onReorder={onReorder}
        onAccess={onAccess}
        disabled={disabled}
        original={provenance ? "generatedImage" : "originalImage"}
      />
      <section className={styles.panel}>
        <h2>
          {item
            ? item.type === "group"
              ? c("group")
              : t(`layerTypes.${item.type}`)
            : t("properties")}
        </h2>
        {item ? (
          <fieldset disabled={disabled} className={styles.controls}>
            {ornament?.type === "shape" && (
              <ColorField label={c("fill")} value={ornament.color} palette={kit.palette}
                onChange={(color) => onUpdate(item.id, (layer) => layer.type === "group"
                  ? { ...layer, children: layer.children.map((child) =>
                    child.type === "shape" ? { ...child, color } : child) }
                  : layer)} />
            )}
            {item.type === "text" && (
              <TextProperties
                item={item}
                kit={kit}
                width={width}
                height={height}
                onText={(text) => onText(item.id, text)}
                update={(patch: Partial<TextLayer>) =>
                  onUpdate(item.id, (layer) =>
                    layer.type === "text" ? { ...layer, ...patch } : layer,
                  )
                }
              />
            )}
            {item.type === "shape" && (
              <ShapeProperties
                item={item}
                kit={kit}
                width={width}
                update={(patch: Partial<ShapeLayer>) =>
                  onUpdate(item.id, (layer) =>
                    layer.type === "shape" ? { ...layer, ...patch } : layer,
                  )
                }
              />
            )}
            <OpacityField
              item={item}
              update={(opacity) => onUpdate(item.id, (layer) => ({ ...layer, opacity }))}
            />
            {item.type === "effect" && <EffectBlend value={item.blendMode}
              update={(blendMode) => onUpdate(item.id, (layer) => ({ ...layer, blendMode }))} />}
            <details className={styles.details}>
              <summary>{studio(nested ? "groupPosition" : "position")}</summary>
              <div className={styles.fieldGrid}>
                <NumberField label={studio("x")} min={-width * 4} max={width * 4}
                  value={item.x * width} onChange={(x) => onUpdate(item.id, (layer) => ({ ...layer, x: x / width }))} />
                <NumberField label={studio("y")} min={-height * 4} max={height * 4}
                  value={item.y * height} onChange={(y) => onUpdate(item.id, (layer) => ({ ...layer, y: y / height }))} />
                {item.type !== "group" && <>
                  <NumberField label={studio("width")} min={1} max={width * 4}
                    value={item.width * width}
                    onChange={(value) => onUpdate(item.id, (layer) => ({ ...layer, width: value / width }))} />
                  <NumberField label={studio("height")} min={1} max={height * 4}
                    value={item.height * height}
                    onChange={(value) => onUpdate(item.id, (layer) => ({ ...layer, height: value / height }))} />
                </>}
                <NumberField label={c("rotation")} min={-360} max={360}
                  value={item.rotation} onChange={(rotation) => onUpdate(item.id, (layer) => ({ ...layer, rotation }))} />
                <NumberField label={c("scale")} min={1} max={10000}
                  value={item.scale * 100}
                  onChange={(scale) => onUpdate(item.id, (layer) => ({ ...layer, scale: scale / 100 }))} />
              </div>
            </details>
            <details className={styles.details}>
              <summary>{c("layerDetails")}</summary>
              <label className={styles.field}>
                {c("layerName")}
                <input
                  key={`${item.id}:${item.name}`}
                  dir="auto"
                  maxLength={100}
                  defaultValue={item.name ?? ""}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  onBlur={(event) => {
                    const name = event.currentTarget.value.trim() || undefined;
                    if (name !== item.name) onUpdate(item.id, (layer) => ({ ...layer, name }));
                  }}
                />
              </label>
            </details>
          </fieldset>
        ) : (
          <p className={styles.muted}>{t(selected.size > 1 ? "multipleLayers" : "selectLayer")}</p>
        )}
        {layerControls}
      </section>
      {provenance && (
        <details className={`${styles.panel} ${styles.details}`}>
          <summary>{t("provenance")}</summary>
          <div className={styles.badges}>
            <ProviderBadge provenance={provenance} />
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
          <QualityReasons reasons={provenance.qc?.reasons} />
        </details>
      )}
    </aside>
  );
}

export function QualityReasons({ reasons }: { reasons?: string[] }) {
  if (!reasons?.length) return null;
  return <ul className={styles.qualityReasons}>
    {reasons.map((reason, index) => <li key={index} dir="auto">{reason}</li>)}
  </ul>;
}
