"use client";

import { canvasFormats } from "@ipig/canvas/formats";
import {
  canvasFormatId,
  canvasSizeSchema,
  effectBlendModeSchema,
  fullImageCrop,
  lightEffectSchema,
  maxCanvasDimension,
  resizeModeSchema,
  type CanvasDocument,
  type CanvasSize,
  type LightEffect,
  type ResizeMode,
} from "@ipig/canvas/schema";
import type { CanvasEditStatus } from "@ipig/canvas/ai-edit";
import { Blend, Leaf, PanelTop, Sparkle, Sun } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import styles from "./editor.module.css";

type Base = CanvasDocument["baseImage"];
export type EditEstimates = Record<"openai" | "codex", { enabled: boolean; usd: number }>;
export type EditProvider = keyof EditEstimates;

function RangeField({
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
      <span className={styles.fieldHeading}>
        {label} <bdi className={styles.number}>{Math.round(value)}</bdi>
      </span>
      <input
        aria-label={label}
        type="range"
        dir="ltr"
        min={min}
        max={max}
        value={Math.round(value)}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

export function RepositionControls({
  base,
  update,
}: {
  base: Base;
  update: (patch: Partial<Base>) => void;
}) {
  const t = useTranslations("Canvas.imageTools");
  return (
    <>
      <RangeField
        label={t("zoomImage")}
        min={100}
        max={400}
        value={base.zoom * 100}
        onChange={(value) => update({ zoom: value / 100 })}
      />
      {(["offsetX", "offsetY"] as const).map((key) => (
        <RangeField
          key={key}
          label={t(key)}
          min={-100}
          max={100}
          value={base[key] * 100}
          onChange={(value) => update({ [key]: value / 100 })}
        />
      ))}
    </>
  );
}

export function CropControls({
  base,
  editing,
  toggle,
  update,
}: {
  base: Base;
  editing: boolean;
  toggle: () => void;
  update: (patch: Partial<Base>) => void;
}) {
  const t = useTranslations("Canvas.imageTools");
  const { crop } = base;
  const cropEdges = [
    {
      key: "cropLeft",
      start: crop.x,
      end: crop.x + crop.width,
      axis: "x",
      span: "width",
      leading: true,
    },
    {
      key: "cropRight",
      start: crop.x,
      end: crop.x + crop.width,
      axis: "x",
      span: "width",
      leading: false,
    },
    {
      key: "cropTop",
      start: crop.y,
      end: crop.y + crop.height,
      axis: "y",
      span: "height",
      leading: true,
    },
    {
      key: "cropBottom",
      start: crop.y,
      end: crop.y + crop.height,
      axis: "y",
      span: "height",
      leading: false,
    },
  ] as const;
  return (
    <>
      <div className={styles.fieldGrid}>
        <button type="button" className={styles.button} aria-pressed={editing} onClick={toggle}>
          {t("crop")}
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            const rotations = [0, 90, 180, 270] as const;
            update({
              rotation: rotations[(rotations.indexOf(base.rotation) + 1) % rotations.length],
            });
          }}
        >
          {t("rotate")}
        </button>
        {(["flipX", "flipY"] as const).map((key) => (
          <button
            key={key}
            type="button"
            className={styles.button}
            aria-pressed={base[key]}
            onClick={() => update({ [key]: !base[key] })}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {editing && (
        <>
          <p className={styles.muted}>{t("dragImage")}</p>
          {cropEdges.map(({ key, start, end, axis, span, leading }) => (
            <RangeField
              key={key}
              label={t(key)}
              min={0}
              max={Math.max(0, Math.floor((leading ? end - 0.05 : 0.95 - start) * 100 + 1e-6))}
              value={(leading ? start : 1 - end) * 100}
              onChange={(value) =>
                update({
                  crop: {
                    ...crop,
                    [axis]: leading ? value / 100 : start,
                    [span]: Math.max(0.05, leading ? end - value / 100 : 1 - value / 100 - start),
                  },
                })
              }
            />
          ))}
          <RepositionControls base={base} update={update} />
          <button
            type="button"
            className={styles.button}
            onClick={() =>
              update({
                crop: fullImageCrop,
                rotation: 0,
                flipX: false,
                flipY: false,
                zoom: 1,
                offsetX: 0,
                offsetY: 0,
              })
            }
          >
            {t("resetCrop")}
          </button>
        </>
      )}
    </>
  );
}

const effects = { glow: Sun, sparkle: Sparkle, leak: Blend, window: PanelTop, leaf: Leaf };
export function LightEffects({ insert }: { insert: (effect: LightEffect, name: string) => void }) {
  const t = useTranslations("Canvas.imageTools");
  return (
    <div className={styles.fieldGrid}>
      {lightEffectSchema.options.map((effect) => {
        const Icon = effects[effect];
        return (
          <button
            key={effect}
            type="button"
            className={styles.effectTile}
            onClick={() => insert(effect, t(`effects.${effect}`))}
          >
            <Icon aria-hidden="true" /> {t(`effects.${effect}`)}
          </button>
        );
      })}
    </div>
  );
}

export function EffectBlend({
  value,
  update,
}: {
  value: string;
  update: (mode: (typeof effectBlendModeSchema.options)[number]) => void;
}) {
  const t = useTranslations("Canvas.imageTools");
  return (
    <label className={styles.field}>
      {t("blend")}
      <select
        value={value}
        onChange={(event) => update(effectBlendModeSchema.parse(event.currentTarget.value))}
      >
        {value === "source-over" && (
          <option value="source-over" disabled>
            {t("blendModes.source-over")}
          </option>
        )}
        {effectBlendModeSchema.options.map((mode) => (
          <option key={mode} value={mode}>
            {t(`blendModes.${mode}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EditStatus({
  status,
  requestError,
}: {
  status?: CanvasEditStatus | null;
  requestError: string | null;
}) {
  const t = useTranslations("Canvas.imageTools");
  if (requestError) {
    return (
      <p role="alert" className={styles.toolError}>
        {t(requestError === "conflict" ? "conflict" : "requestFailed")}
      </p>
    );
  }
  if (status?.status === "queued") return <p role="status">{t("queued")}</p>;
  if (status?.status === "failed")
    return (
      <p role="alert" className={styles.toolError}>
        {t(`errors.${status.error ?? "JobFailed"}`)}
      </p>
    );
  return null;
}

function EditProviderSelect({
  estimates,
  provider,
  onProvider,
}: {
  estimates: EditEstimates | undefined;
  provider: EditProvider;
  onProvider: (provider: EditProvider) => void;
}) {
  const t = useTranslations("Canvas");
  const tools = useTranslations("Canvas.imageTools");
  const formatter = useFormatter();
  if (!estimates) return <p className={styles.muted}>{tools("unavailable")}</p>;
  const cost = formatter.number(estimates[provider].usd, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
  return (
    <>
      <label className={styles.field}>
        {tools("provider")}
        <select
          value={provider}
          onChange={(event) =>
            onProvider(event.currentTarget.value === "codex" ? "codex" : "openai")
          }
        >
          {(["openai", "codex"] as const).map((id) => (
            <option key={id} value={id} disabled={!estimates[id].enabled}>
              {t(`providers.${id}`)}
            </option>
          ))}
        </select>
      </label>
      <p className={styles.estimate} data-provider={provider}>
        {tools.rich("estimate", {
          cost,
          provider: t(`providers.${provider}`),
          bdi: (value) => <bdi>{value}</bdi>,
        })}
      </p>
    </>
  );
}

export function AiControls({
  brushing,
  onBrush,
  hasMask,
  clearMask,
  estimates,
  provider,
  onProvider,
  submit,
}: {
  brushing: boolean;
  onBrush: (brush: boolean) => void;
  hasMask: boolean;
  clearMask: () => void;
  estimates: EditEstimates | undefined;
  provider: EditProvider;
  onProvider: (provider: EditProvider) => void;
  submit: (operation: "edit" | "relight", instruction: string) => void;
}) {
  const t = useTranslations("Canvas.imageTools");
  const [instruction, setInstruction] = useState("");
  const [relight, setRelight] = useState(false);
  return (
    <>
      <div
        className={`${styles.segment} ${styles.editSegment}`}
        role="group"
        aria-label={t("editArea")}
      >
        <button type="button" aria-pressed={!brushing} onClick={() => onBrush(false)}>
          {t("wholeImage")}
        </button>
        <button type="button" aria-pressed={brushing} onClick={() => onBrush(true)}>
          {t("brushMask")}
        </button>
      </div>
      {brushing && (
        <>
          <p className={styles.muted}>{t("paintMask")}</p>
          <button type="button" className={styles.button} disabled={!hasMask} onClick={clearMask}>
            {t("clearMask")}
          </button>
        </>
      )}
      <label className={styles.field}>
        {t("instruction")}
        <textarea
          dir="auto"
          rows={4}
          maxLength={1000}
          value={instruction}
          onChange={(event) => {
            setInstruction(event.currentTarget.value);
          }}
        />
      </label>
      <div className={styles.toolChips}>
        <button
          type="button"
          className={styles.button}
          aria-pressed={relight}
          onClick={() => {
            const next = !relight;
            setRelight(next);
            if (next) setInstruction(t("relightPreset"));
            else if (instruction === t("relightPreset")) setInstruction("");
          }}
        >
          {t("relight")}
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setRelight(false);
            setInstruction(t("removePreset"));
          }}
        >
          {t("removeObject")}
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setRelight(false);
            setInstruction(t("backgroundPreset"));
          }}
        >
          {t("extendBackground")}
        </button>
      </div>
      <EditProviderSelect estimates={estimates} provider={provider} onProvider={onProvider} />
      <button
        type="button"
        className={styles.primary}
        disabled={!estimates?.[provider].enabled || !instruction.trim() || (brushing && !hasMask)}
        onClick={() => submit(relight ? "relight" : "edit", instruction.trim())}
      >
        {t("generate")}
      </button>
    </>
  );
}

export function formatLabel(size: CanvasSize, custom?: string) {
  const preset = canvasFormats.findIndex((item) => canvasFormatId(item) === canvasFormatId(size));
  const ratio = ["4:5", "1:1", "9:16"][preset] ?? custom;
  return `${ratio ? `${ratio} · ` : ""}${size.width} × ${size.height}`;
}

export function ResizeControls({
  document,
  target,
  onTarget,
  estimates,
  provider,
  onProvider,
  apply,
  updateBase,
}: {
  document: CanvasDocument;
  target: string;
  onTarget: (target: string) => void;
  estimates: EditEstimates | undefined;
  provider: EditProvider;
  onProvider: (provider: EditProvider) => void;
  apply: (size: CanvasSize, mode: ResizeMode, background: string) => void;
  updateBase: (patch: Partial<Base>) => void;
}) {
  const t = useTranslations("Canvas.imageTools");
  const [custom, setCustom] = useState({
    width: String(document.size.width),
    height: String(document.size.height),
  });
  const [mode, setMode] = useState<ResizeMode>(document.baseImage.resizeMode ?? "crop");
  const [background, setBackground] = useState(document.background.slice(0, 7));
  const presetSize = canvasFormats.find((size) => canvasFormatId(size) === target);
  const size = canvasSizeSchema.safeParse(
    presetSize ?? { width: Number(custom.width), height: Number(custom.height) },
  );
  return (
    <>
      <label className={styles.field}>
        {t("format")}
        <select value={target} onChange={(event) => onTarget(event.currentTarget.value)}>
          {canvasFormats.map((size) => (
            <option key={canvasFormatId(size)} value={canvasFormatId(size)} dir="ltr">
              {formatLabel(size)}
            </option>
          ))}
          <option value="custom">{t("custom")}</option>
        </select>
      </label>
      {target === "custom" && (
        <div className={styles.fieldGrid}>
          {(["width", "height"] as const).map((axis) => (
            <label key={axis} className={styles.field}>
              {t(axis)}
              <input
                type="number"
                dir="ltr"
                min={1}
                max={maxCanvasDimension}
                value={custom[axis]}
                onChange={(event) => setCustom({ ...custom, [axis]: event.currentTarget.value })}
              />
            </label>
          ))}
        </div>
      )}
      {!size.success && (
        <p role="alert" className={styles.toolError}>
          {t("sizeError", { max: maxCanvasDimension })}
        </p>
      )}
      <label className={styles.field}>
        {t("resizeMode")}
        <select
          value={mode}
          onChange={(event) => setMode(resizeModeSchema.parse(event.currentTarget.value))}
        >
          {resizeModeSchema.options.map((mode) => (
            <option key={mode} value={mode}>
              {t(`modes.${mode}`)}
            </option>
          ))}
        </select>
      </label>
      {mode === "color" && (
        <label className={styles.field}>
          {t("background")}
          <input
            type="color"
            value={background}
            onChange={(event) => setBackground(event.currentTarget.value)}
          />
        </label>
      )}
      {mode === "extend" && (
        <EditProviderSelect estimates={estimates} provider={provider} onProvider={onProvider} />
      )}
      <button
        type="button"
        className={styles.primary}
        disabled={!size.success || (mode === "extend" && !estimates?.[provider].enabled)}
        onClick={() => {
          if (size.success)
            apply(size.data, mode, mode === "color" ? background : document.background);
        }}
      >
        {t(mode === "extend" ? "generateExtend" : "saveFormat")}
      </button>
      {mode === "crop" &&
        document.baseImage.resizeMode === "crop" &&
        size.success &&
        canvasFormatId(size.data) === canvasFormatId(document.size) && (
          <RepositionControls base={document.baseImage} update={updateBase} />
        )}
    </>
  );
}
