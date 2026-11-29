"use client";

import { neutralAdjustments, type CanvasDocument, type CanvasLayer } from "@ipig/canvas/schema";
import type { CanvasProvenance } from "@ipig/db/canvas-queries";
import { ChevronLeft, CircleHelp, Hand, Minus, Plus, Redo2, Undo2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { setLocale } from "../i18n/set-locale";
import { CanvasInspector, ToolPanel, type Approval, type Tool } from "./editor-panels";
import styles from "./editor.module.css";
import { useDesign, type VersionInfo } from "./use-design";

const CanvasSurface = dynamic(
  () => import("./canvas-surface").then((module) => module.CanvasSurface),
  { ssr: false },
);
const editable = (layer: CanvasLayer) => layer.visible && !layer.locked;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const shortcutGroups = [
  "undo",
  "redo",
  "duplicate",
  "delete",
  "nudge",
  "zoom",
  "fit",
  "selectAll",
  "pan",
] as const;

export function CanvasEditor({
  id,
  document: initialDocument,
  revision,
  version,
  versions,
  sourceName,
  backHref,
  provenance,
  approval,
}: {
  id: string;
  document: CanvasDocument;
  revision: string;
  version: number;
  versions: VersionInfo[];
  sourceName?: string;
  backHref: string;
  provenance?: CanvasProvenance;
  approval?: Approval;
}) {
  const t = useTranslations("Canvas");
  const shell = useTranslations("Shell");
  const locale = useLocale();
  const format = useFormatter();
  const design = useDesign({ id, document: initialDocument, revision, version, versions });
  const { document, edit, busy } = design;
  const stage = useRef<HTMLElement>(null);
  const history = useRef<HTMLDialogElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  // The stage effect reads the theme and enables the editor controls after hydration.
  const [colors, setColors] = useState<{ accent: string; surface: string; ink: string } | null>(
    null,
  );
  const ready = colors !== null;
  const [padding, setPadding] = useState(0);
  const [tool, setTool] = useState<Tool>("adjust");
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [panTool, setPanTool] = useState(false);
  const [space, setSpace] = useState(false);
  const [versionName, setVersionName] = useState("");
  const selected = useMemo(
    () =>
      new Set(
        document.layers
          .filter((layer) => editable(layer) && selection.has(layer.id))
          .map(({ id }) => id),
      ),
    [document.layers, selection],
  );
  const { width, height } = document.size;
  const fit = Math.max(
    0.01,
    Math.min((viewport.width - padding * 2) / width, (viewport.height - padding * 2) / height, 1),
  );
  const scale = zoom ?? Math.min(fit, 0.4);

  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    const style = getComputedStyle(host);
    setColors({
      accent: style.getPropertyValue("--color-accent").trim(),
      surface: style.getPropertyValue("--color-surface").trim(),
      ink: style.getPropertyValue("--color-ink").trim(),
    });
    setPadding(Number.parseFloat(style.getPropertyValue("--space-32")));
    const observer = new ResizeObserver(([entry]) =>
      setViewport({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      }),
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  function select(layerId?: string, extend?: boolean) {
    if (!layerId) {
      setSelection(new Set());
      return;
    }
    const next = extend ? new Set(selected) : new Set<string>();
    if (next.has(layerId)) next.delete(layerId);
    else next.add(layerId);
    setSelection(next);
  }

  function move(ids: ReadonlySet<string>, dx: number, dy: number) {
    if (!ids.size || (!dx && !dy)) return;
    edit((current) => ({
      ...current,
      layers: current.layers.map((layer) =>
        ids.has(layer.id) && editable(layer)
          ? { ...layer, x: clamp(layer.x + dx, -4, 4), y: clamp(layer.y + dy, -4, 4) }
          : layer,
      ),
    }));
  }

  function updateLayer(id: string, update: (layer: CanvasLayer) => CanvasLayer) {
    edit((current) => ({
      ...current,
      layers: current.layers.map((layer) => (layer.id === id ? update(layer) : layer)),
    }));
  }

  function add(kind: "text" | "shape") {
    if (!colors || document.layers.length >= 100) return;
    const placement = {
      id: crypto.randomUUID(),
      x: 0.12,
      y: 0.12,
      width: 0.72,
      height: 0.13,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: "source-over" as const,
    };
    const color = colors.ink;
    const layer: CanvasLayer =
      kind === "text"
        ? {
            ...placement,
            type: "text",
            text: t("defaultText"),
            fontFamily: "Arial",
            fontSize: 0.07,
            weight: "normal",
            align: "start",
            direction: locale === "ar" ? "rtl" : "ltr",
            color,
          }
        : { ...placement, type: "shape", shape: "rectangle", width: 0.3, opacity: 0.7, color };
    edit((current) => ({ ...current, layers: [...current.layers, layer] }));
    setSelection(new Set([layer.id]));
  }

  function duplicate() {
    const copies = document.layers
      .filter((layer) => selected.has(layer.id))
      .slice(0, 100 - document.layers.length)
      .map((layer) => ({
        ...layer,
        id: crypto.randomUUID(),
        x: Math.min(4, layer.x + 0.025),
        y: Math.min(4, layer.y + 0.025),
      }));
    if (!copies.length) return;
    edit((current) => ({ ...current, layers: [...current.layers, ...copies] }));
    setSelection(new Set(copies.map(({ id }) => id)));
  }

  function changeZoom(factor: number, anchor = { x: viewport.width / 2, y: viewport.height / 2 }) {
    const next = clamp(scale * factor, 0.02, 4);
    const center = { x: viewport.width / 2, y: viewport.height / 2 };
    setPan({
      x: anchor.x - center.x - ((anchor.x - center.x - pan.x) * next) / scale,
      y: anchor.y - center.y - ((anchor.y - center.y - pan.y) * next) / scale,
    });
    setZoom(next);
  }

  const shortcuts = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target;
    if (
      history.current?.open ||
      (target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable], [popover]:popover-open"))
    )
      return;
    if (event.altKey) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (
      !command &&
      key === " " &&
      !(target instanceof HTMLElement && target.closest("button, a"))
    ) {
      event.preventDefault();
      setSpace(true);
      return;
    }
    if (key === "+" || key === "=" || key === "-") {
      event.preventDefault();
      changeZoom(key === "-" ? 1 / 1.2 : 1.2);
      return;
    }
    if (key === "0") {
      event.preventDefault();
      setZoom(fit);
      setPan({ x: 0, y: 0 });
      return;
    }
    if (busy) return;
    const commandKey = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : key;
    if (command && ["z", "y", "a", "d"].includes(commandKey)) {
      event.preventDefault();
      if (commandKey === "z") design.travel(event.shiftKey ? "redo" : "undo");
      if (commandKey === "y") design.travel("redo");
      if (commandKey === "a")
        setSelection(new Set(document.layers.filter(editable).map(({ id }) => id)));
      if (commandKey === "d") duplicate();
      return;
    }
    if (!command && selected.size && (key === "delete" || key === "backspace")) {
      event.preventDefault();
      edit((current) => ({
        ...current,
        layers: current.layers.filter((layer) => !selected.has(layer.id)),
      }));
    }
    const arrows = {
      arrowleft: [-1, 0],
      arrowright: [1, 0],
      arrowup: [0, -1],
      arrowdown: [0, 1],
    } as const;
    if (!command && selected.size && Object.hasOwn(arrows, key)) {
      event.preventDefault();
      const [dx, dy] = arrows[key as keyof typeof arrows];
      const distance = event.shiftKey ? 10 : 1;
      move(selected, (dx * distance) / width, (dy * distance) / height);
    }
  });

  useEffect(() => {
    const press = (event: KeyboardEvent) => shortcuts(event);
    const release = (event: KeyboardEvent) => {
      if (event.key === " ") setSpace(false);
    };
    const blur = () => setSpace(false);
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
    };
  }, []);

  return (
    <main id="main-content" tabIndex={-1} className={styles.editor}>
      <header className={styles.topBar}>
        <a
          className={styles.iconButton}
          aria-label={t("back")}
          href={backHref}
          onClick={async (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (await design.flush()) window.location.assign(backHref);
          }}
        >
          <ChevronLeft className={styles.directional} aria-hidden="true" />
        </a>
        <div className={styles.heading}>
          <h1>{sourceName ? <bdi>{sourceName}</bdi> : t("title")}</h1>
          <span className={styles.muted} role="status">
            {t(`saveState.${design.state}`)} · {t("version", { number: design.version })}
          </span>
        </div>
        <span className={styles.separator} />
        <button
          type="button"
          className={styles.iconButton}
          aria-label={t("undo")}
          title={t("undo")}
          disabled={!design.canUndo || busy}
          onClick={() => design.travel("undo")}
        >
          <Undo2 className={styles.directional} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={t("redo")}
          title={t("redo")}
          disabled={!design.canRedo || busy}
          onClick={() => design.travel("redo")}
        >
          <Redo2 className={styles.directional} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.button}
          disabled={!ready}
          onClick={() => history.current?.showModal()}
        >
          {t("history")}
        </button>
        <div className={styles.topActions}>
          <span className={styles.zoomControl}>
            <span>{t("canvasSize")}</span>{" "}
            <bdi className={styles.number} dir="ltr">
              {width} × {height}
            </bdi>
          </span>
          <div className={styles.zoomControl} role="group" aria-label={t("zoom")}>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={t("zoomOut")}
              disabled={!ready}
              onClick={() => changeZoom(1 / 1.2)}
            >
              <Minus aria-hidden="true" />
            </button>
            <bdi className={styles.number}>{format.number(scale, { style: "percent" })}</bdi>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={t("zoomIn")}
              disabled={!ready}
              onClick={() => changeZoom(1.2)}
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={t("pan")}
            title={t("pan")}
            aria-pressed={panTool || space}
            disabled={!ready}
            onClick={() => setPanTool(!panTool)}
          >
            <Hand aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={t("shortcuts")}
            title={t("shortcuts")}
            popoverTarget="canvas-shortcuts"
          >
            <CircleHelp aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.button}
            aria-label={shell("switchLanguage")}
            disabled={!ready}
            onClick={async () => {
              if (await design.flush()) await setLocale(locale === "ar" ? "en" : "ar");
            }}
          >
            {shell("languageCodes")}
          </button>
          <button type="button" className={styles.button} disabled title={t("toolUnavailable")}>
            {t("saveTemplate")}
          </button>
          <button type="button" className={styles.primary} popoverTarget="canvas-export">
            {t("export")}
          </button>
        </div>
      </header>

      <div
        id="canvas-shortcuts"
        popover="auto"
        role="region"
        aria-label={t("shortcuts")}
        className={styles.popover}
      >
        <h2>{t("shortcuts")}</h2>
        <dl className={styles.shortcuts}>
          {shortcutGroups.map((key) => (
            <div key={key}>
              <dt>{t(`keys.${key}.label`)}</dt>
              <dd>
                <kbd dir="ltr">{t(`keys.${key}.hint`)}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div id="canvas-export" popover="auto" className={styles.popover}>
        <p>{t("exportUnavailable")}</p>
      </div>
      {(design.state === "failed" || design.state === "conflict") && (
        <div className={styles.saveError} role="alert">
          {t(design.state === "conflict" ? "conflictMessage" : "saveError")}
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              if (design.state === "conflict") design.reload();
              else void design.retry();
            }}
          >
            {t(design.state === "conflict" ? "reload" : "retry")}
          </button>
        </div>
      )}

      <div className={styles.workspace}>
        <ToolPanel
          tool={tool}
          onTool={setTool}
          adjustments={document.baseImage.adjustments}
          ready={ready}
          disabled={busy || !ready}
          onAdjust={(key, value) =>
            edit((current) => ({
              ...current,
              baseImage: {
                ...current.baseImage,
                adjustments: { ...current.baseImage.adjustments, [key]: value },
              },
            }))
          }
          onReset={() =>
            edit((current) => ({
              ...current,
              baseImage: { ...current.baseImage, adjustments: neutralAdjustments },
            }))
          }
          onAdd={add}
        />
        <section
          ref={stage}
          className={styles.stage}
          aria-label={t("artboard")}
          data-panning={panTool || space}
          tabIndex={0}
        >
          {colors && viewport.width > 0 && viewport.height > 0 && (
            <CanvasSurface
              designId={id}
              document={document}
              selected={selected}
              onSelect={select}
              onMove={move}
              scale={scale}
              viewport={viewport}
              panning={panTool || space}
              pan={pan}
              onPan={setPan}
              onZoom={changeZoom}
              accent={colors.accent}
              surface={colors.surface}
              ink={colors.ink}
              disabled={busy}
            />
          )}
          <span className={styles.safeArea}>{t("safeArea")}</span>
        </section>
        <CanvasInspector
          layers={document.layers}
          selected={selected}
          onSelect={select}
          onOpacity={(id, opacity) => updateLayer(id, (layer) => ({ ...layer, opacity }))}
          onText={(id, text) =>
            updateLayer(id, (layer) => (layer.type === "text" ? { ...layer, text } : layer))
          }
          onAlign={(id, align) =>
            updateLayer(id, (layer) => (layer.type === "text" ? { ...layer, align } : layer))
          }
          provenance={provenance}
          approval={approval}
          disabled={busy || !ready}
        />
      </div>

      <dialog ref={history} className={styles.dialog} aria-labelledby="canvas-history-title">
        <header className={styles.dialogHeader}>
          <h2 id="canvas-history-title">{t("history")}</h2>
          <button type="button" className={styles.button} onClick={() => history.current?.close()}>
            {t("close")}
          </button>
        </header>
        <form
          className={styles.versionForm}
          onSubmit={async (event) => {
            event.preventDefault();
            if (await design.changeVersion({ action: "name", name: versionName }))
              setVersionName("");
          }}
        >
          <label className={styles.field}>
            {t("versionName")}
            <input
              dir="auto"
              value={versionName}
              maxLength={100}
              required
              onChange={(event) => setVersionName(event.currentTarget.value)}
            />
          </label>
          <button
            type="submit"
            className={styles.button}
            disabled={!versionName.trim() || busy || design.state === "conflict"}
          >
            {t("saveVersion")}
          </button>
        </form>
        {design.state === "failed" && (
          <p role="alert">
            {t("saveError")}{" "}
            <button type="button" className={styles.button} onClick={() => void design.retry()}>
              {t("retry")}
            </button>
          </p>
        )}
        {design.state === "conflict" && <p role="alert">{t("conflictMessage")}</p>}
        {design.versions.length ? (
          <ol className={styles.versionList}>
            {design.versions.map((item) => (
              <li key={item.number}>
                <span>
                  <bdi>{item.name ?? t("version", { number: item.number })}</bdi>
                  <time className={styles.muted} dateTime={item.updatedAt}>
                    {format.dateTime(new Date(item.updatedAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: "UTC",
                    })}
                  </time>
                </span>
                <button
                  type="button"
                  className={styles.button}
                  disabled={busy || design.state === "conflict"}
                  onClick={async () => {
                    if (await design.changeVersion({ action: "restore", version: item.number }))
                      setSelection(new Set());
                  }}
                >
                  {t("restore")}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.muted}>{t("noVersions")}</p>
        )}
        <button
          type="button"
          className={styles.button}
          disabled={busy || design.state === "conflict"}
          onClick={async () => {
            if (await design.changeVersion({ action: "revert" })) setSelection(new Set());
          }}
        >
          {t("revert")}
        </button>
      </dialog>
    </main>
  );
}
