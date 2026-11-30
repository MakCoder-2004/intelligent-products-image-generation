"use client";

import {
  allLayers,
  canvasFormatId,
  canvasDocumentSchema,
  isHidden,
  neutralAdjustments,
  type CanvasDocument,
  type CanvasLayer,
  type CanvasSize,
  type ResizeMode,
} from "@ipig/canvas/schema";
import { availableFormats, canvasFormats, resizeCanvas, switchCanvasFormat } from "@ipig/canvas/formats";
import { lightEffectLayer } from "@ipig/canvas/effects";
import type { CanvasEditStatus } from "@ipig/canvas/ai-edit";
import {
  alignBounds,
  composePose,
  distributeBounds,
  flipLayer,
  layerLayout,
  localDelta,
  type Alignment,
  type Axis,
  type Point,
} from "@ipig/canvas/layout";
import type { CanvasProvenance } from "@ipig/db/canvas-queries";
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical,
  AlignStartHorizontal, AlignStartVertical, ChevronLeft, CircleHelp, Eye, EyeOff, Focus,
  Hand, Minus, Plus, Redo2, Scan, Trash2, Undo2,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { setLocale } from "../i18n/set-locale";
import { ProviderBadge } from "../components/provider-badge";
import { CanvasInspector, QualityReasons, ToolPanel, type Approval, type Tool } from "./editor-panels";
import styles from "./editor.module.css";
import { useDesign, type VersionInfo } from "./use-design";
import { canvasAssetUrl, type CanvasKit } from "./asset-types";
import { ElementInserts, TextInserts } from "./content-tools";
import {
  cloneLayer,
  containsLock,
  createGroup,
  editList,
  indexLayers,
  moveLayer,
  reorderLayers,
  unwrapGroup,
  updateLayers,
} from "./layer-actions";
import { insertImage, insertShape, insertText, type Preset } from "./presets";
import { importPosterPieces, insertOrnament, posterPalette, posterSections, type PosterLayout } from "./poster-layouts";
import { OrnamentGallery, PosterGallery } from "./poster-tools";
import { usePosterPhoto } from "./poster-photo";
import { canvasFontUrl, useFonts } from "./use-fonts";
import { useLibrary } from "./use-library";
import type { LayerTransform } from "./canvas-surface";
import { encodeMask } from "./artboard-gestures";
import { AiControls, CropControls, EditStatus, LightEffects, ResizeControls, formatLabel, type EditEstimates, type EditProvider } from "./image-tools";
import { useCanvasEdit } from "./use-canvas-edit";
import { TemplateDialog, TemplateLibrary, useTemplateApply, useTemplateLibrary } from "./template-panel";
import type { TemplateCard } from "./template-data";

const CanvasSurface = dynamic(
  () => import("./canvas-surface").then((module) => module.CanvasSurface),
  { ssr: false, loading: CanvasLoading },
);

function CanvasLoading() {
  const t = useTranslations("Canvas");
  return <p role="status" className={styles.stageMessage}>{t("loadingImage")}</p>;
}
const editable = (layer: CanvasLayer) => !isHidden(layer) && !containsLock(layer);
const layoutActions = ["left", "center", "right", "top", "middle", "bottom"] as const;
const layoutIcons = [
  AlignStartVertical, AlignCenterVertical, AlignEndVertical,
  AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal,
] as const;
const axes = ["x", "y"] as const;
const emptySelection = new Set<string>();
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const presetTarget = (size: CanvasSize) => {
  const id = canvasFormatId(size);
  return canvasFormats.some((preset) => canvasFormatId(preset) === id) ? id : "custom";
};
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
  productTitle,
  backHref,
  initialKit,
  provenance,
  approval,
  editImages,
  initialEditStatus,
  estimates,
  initialTemplates,
}: {
  id: string;
  document: CanvasDocument;
  revision: string;
  version: number;
  versions: VersionInfo[];
  sourceName?: string;
  productTitle?: { nameAr: string | null; nameEn: string | null; sku: string };
  backHref: string;
  initialKit: CanvasKit;
  provenance?: CanvasProvenance;
  approval?: Approval;
  editImages: { key: string; provenance: CanvasProvenance }[];
  initialEditStatus: CanvasEditStatus | null;
  estimates?: EditEstimates;
  initialTemplates?: TemplateCard[];
}) {
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const tools = useTranslations("Canvas.imageTools");
  const studio = useTranslations("Canvas.studio");
  const shell = useTranslations("Shell");
  const locale = useLocale();
  const format = useFormatter();
  const design = useDesign({ id, document: initialDocument, revision, version, versions });
  const { document, edit } = design;
  const ai = useCanvasEdit(id, initialEditStatus, design.flushRevision, design.reload);
  const templateApply = useTemplateApply(id, design.flushRevision, design.reload);
  const templates = useTemplateLibrary(id, initialTemplates, design.flushRevision);
  const busy = design.busy || ai.busy || templateApply.busy;
  const mask = useRef<HTMLCanvasElement>(null);
  const [hasMask, setHasMask] = useState(false);
  const [brushing, setBrushing] = useState(false);
  const [cropMode, setCropMode] = useState(false);
  const [provider, setProvider] = useState<EditProvider>(
    estimates?.openai.enabled === false && estimates.codex.enabled ? "codex" : "openai",
  );
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [exportDenied, setExportDenied] = useState(false);
  const exportBlocked = exportDenied || (approval !== undefined && approval !== "approved");
  const [resizeTarget, setResizeTarget] = useState(() => presetTarget(initialDocument.size));
  const savedFormats = availableFormats(document);
  const activeFormat = canvasFormatId(document.size);
  const currentProvenance = editImages.find(({ key }) => key === document.baseImage.key)?.provenance ?? provenance;
  const library = useLibrary(id, initialKit);
  const { kit, pending, error: libraryError } = library;
  const stage = useRef<HTMLElement>(null);
  const history = useRef<HTMLDialogElement>(null);
  const layoutDialog = useRef<HTMLDialogElement>(null);
  const [pendingLayout, setPendingLayout] = useState<PosterLayout>();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  // The stage effect reads the theme and enables the editor controls after hydration.
  const [colors, setColors] = useState<{
    accent: string;
    surface: string;
    ink: string;
    metrics: { minimum: number; snap: number; anchor: number; turn: number };
  } | null>(null);
  const ready = colors !== null;
  const [padding, setPadding] = useState(0);
  const [tool, setTool] = useState<Tool>(() => initialEditStatus && initialEditStatus.status !== "completed"
    ? initialEditStatus.operation === "extend" ? "resize" : "ai"
    : "layouts");
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [panTool, setPanTool] = useState(false);
  const [space, setSpace] = useState(false);
  const [preview, setPreview] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [versionName, setVersionName] = useState("");
  const index = useMemo(() => indexLayers(document.layers), [document.layers]);
  const layout = useMemo(
    () => layerLayout(document.layers, document.size),
    [document.layers, document.size],
  );
  const selected = new Set([...selection].filter((key) => index.has(key)));
  const active = new Set(
    [...selected].filter((key) => {
      const entry = index.get(key);
      return entry && !entry.blocked && editable(entry.item);
    }),
  );
  const single =
    active.size === 1 && selected.size === 1 ? index.get([...active][0])?.item : undefined;
  const activeEntries = [...active].map((key) => index.get(key)!);
  const siblingSelection = activeEntries.every(
    ({ parentId }) => parentId === activeEntries[0]?.parentId,
  );
  const parentId = activeEntries[0]?.parentId;
  const siblings = parentId && index.get(parentId)?.item;
  const groupable = siblingSelection && active.size > 1;
  const [inlineId, setInlineId] = useState<string>();
  const inline = inlineId && index.get(inlineId);
  const inlineItem =
    inline && !inline.blocked && editable(inline.item) && inline.item.type === "text"
      ? inline.item
      : undefined;
  const fontState = useFonts(document, (key) => canvasFontUrl(id, key));
  useFonts(
    document,
    (key) => canvasFontUrl(id, key),
    tool === "text" || tool === "layouts" || single?.type === "text" ? kit.fonts : undefined,
  );
  const { width, height } = document.size;
  const fit = Math.max(
    0.01,
    Math.min((viewport.width - padding * 2) / width, (viewport.height - padding * 2) / height, 1),
  );
  const scale = zoom ?? fit;
  const direction = locale === "ar" ? "rtl" : "ltr";
  const palette = colors && posterPalette(kit, colors);
  const productName = (direction === "rtl" ? productTitle?.nameAr : productTitle?.nameEn)?.trim()
    || productTitle?.sku;
  const posterCopy = {
    heading: productName || kit.name || studio("sampleHeading"),
    label: productName && kit.name ? kit.name : studio("sampleLabel"),
    direction,
  } as const;
  const posterPhotoSource = canvasAssetUrl(id, document.baseImage.key, { width: 220, height: 300 });
  const posterPhoto = usePosterPhoto(tool === "layouts" && ready ? posterPhotoSource : undefined, document);

  function clearMask() {
    const canvas = mask.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setHasMask(false);
  }

  function chooseTool(next: Tool) {
    if (next !== "ai") {
      clearMask();
      setBrushing(false);
    }
    if (next !== "adjust") setCropMode(false);
    if (next === "resize" && next !== tool) setResizeTarget(presetTarget(document.size));
    setTool(next);
  }

  function updateBase(patch: Partial<CanvasDocument["baseImage"]>) {
    edit((current) => ({ ...current, baseImage: { ...current.baseImage, ...patch } }));
  }

  function resetViewport() {
    setPan({ x: 0, y: 0 });
    setZoom(null);
    setInlineId(undefined);
  }

  function togglePreview() {
    if (!preview) {
      clearMask();
      setCropMode(false);
      setBrushing(false);
      setPanTool(false);
      setSpace(false);
    }
    resetViewport();
    setPreview(!preview);
  }

  function selectFormat(value: string) {
    const saved = savedFormats.find(({ size }) => canvasFormatId(size) === value);
    if (saved) {
      if (value === activeFormat) return;
      clearMask();
      setCropMode(false);
      setResizeTarget(presetTarget(saved.size));
      resetViewport();
      edit((current) => switchCanvasFormat(current, saved));
      return;
    }
    chooseTool("resize");
    setResizeTarget(value);
  }

  function applyFormat(size: CanvasSize, mode: ResizeMode, background: string) {
    if (mode === "extend") {
      void ai.submit({ provider, operation: "extend", size });
      return;
    }
    const target = canvasFormatId(size);
    const saved = savedFormats.find((format) => canvasFormatId(format.size) === target);
    edit((current) => resizeCanvas(saved ? switchCanvasFormat(current, saved) : current, size, mode, background));
    resetViewport();
  }

  async function exportFormat(formatId: string) {
    if (exportBlocked || exporting || busy) return;
    setExportError(false);
    setExporting(true);
    try {
      const revision = await design.flushRevision();
      if (!revision) throw new Error("Canvas save failed");
      const query = new URLSearchParams({ revision, format: formatId });
      const response = await fetch(`/canvas/${id}/export?${query}`);
      if (response.status === 403) {
        setExportDenied(true);
        return;
      }
      if (!response.ok) throw new Error("Canvas export failed");
      const url = URL.createObjectURL(await response.blob());
      const link = window.document.createElement("a");
      link.href = url;
      link.download = `canvas-${formatId}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    const style = getComputedStyle(host);
    const color = (token: string) => style.getPropertyValue(token).trim()
      .replace(/^#([\da-f])([\da-f])([\da-f])$/i, "#$1$1$2$2$3$3");
    setColors({
      accent: color("--color-accent"),
      surface: color("--color-surface"),
      ink: color("--color-ink"),
      metrics: {
        minimum: Number.parseFloat(style.getPropertyValue("--space-4")),
        snap: Number.parseFloat(style.getPropertyValue("--space-6")),
        anchor: Number.parseFloat(style.getPropertyValue("--space-10")),
        turn: Number.parseFloat(style.getPropertyValue("--space-24")),
      },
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
    else {
      const ancestors = (id: string) => {
        const keys: string[] = [];
        for (let parent = index.get(id)?.parentId; parent; parent = index.get(parent)?.parentId)
          keys.push(parent);
        return keys;
      };
      const parents = ancestors(layerId);
      for (const key of next) {
        if (parents.includes(key) || ancestors(key).includes(layerId)) next.delete(key);
      }
      next.add(layerId);
    }
    setSelection(next);
  }

  function applyLayers(change: (layers: CanvasLayer[]) => CanvasLayer[], historyKey?: string) {
    let accepted = false;
    edit((current) => {
      const layers = change(current.layers);
      if (layers === current.layers) return current;
      const candidate = { ...current, layers };
      if (!canvasDocumentSchema.safeParse(candidate).success) return current;
      accepted = true;
      return candidate;
    }, historyKey);
    return accepted;
  }

  function move(ids: ReadonlySet<string>, dx: number, dy: number) {
    if (!ids.size || (!dx && !dy)) return;
    applyLayers((layers) =>
      updateLayers(layers, (layer) => {
        const entry = layout.get(layer.id);
        if (!ids.has(layer.id) || !editable(layer) || !entry) return layer;
        return moveLayer(
          layer,
          localDelta({ x: dx * width, y: dy * height }, entry.parent, document.size),
        );
      }),
    );
  }

  function updateLayer(id: string, update: (layer: CanvasLayer) => CanvasLayer, access = false, historyKey?: string) {
    applyLayers((layers) =>
      updateLayers(layers, (layer) =>
        layer.id === id && (access || editable(layer)) ? update(layer) : layer,
      ), historyKey,
    );
  }

  function addLayers(items: CanvasLayer[]) {
    if (applyLayers((layers) => [...layers, ...items]))
      setSelection(new Set(items.map(({ id }) => id)));
  }

  function addText(kind: Preset | "text") {
    if (!colors) return;
    const text = kind === "text" ? t("defaultText") : c(`presetText.${kind}`);
    const item = insertText(kind, text, direction, kit, colors);
    addLayers([item]);
  }

  function applyPoster(layout: PosterLayout) {
    if (!palette) return;
    let headingId: string | undefined;
    const layers = posterSections(layout, document.size, palette, posterCopy, posterPhoto?.sample)
      .flatMap(({ role, pieces }) => {
        const imported = importPosterPieces(pieces, kit, direction);
        if (role === "posterTitle") headingId = imported.findLast((layer) => layer.type === "text")?.id;
        const group = createGroup(new Set(imported.map(({ id }) => id)), imported, studio(role));
        return group ?? imported;
      });
    if (applyLayers(() => layers)) {
      setInlineId(undefined);
      setSelection(headingId ? new Set([headingId]) : emptySelection);
    }
  }

  function deleteSelected() {
    if (applyLayers((layers) =>
      updateLayers(layers, (layer) => (active.has(layer.id) && editable(layer) ? null : layer)),
    )) setSelection(emptySelection);
  }

  function duplicate() {
    const pairs = new Map(
      activeEntries.map(({ item }) => {
        const copy = moveLayer(cloneLayer(item), { x: 0.025, y: 0.025 });
        return [item.id, copy];
      }),
    );
    if (
      pairs.size &&
      applyLayers((layers) => {
        let result = layers;
        for (const { item, parentId } of activeEntries) {
          result = editList(result, parentId, (list) =>
            list.flatMap((layer) => {
              const copy = layer.id === item.id ? pairs.get(layer.id) : undefined;
              return copy ? [layer, copy] : [layer];
            }),
          );
        }
        return result;
      })
    )
      setSelection(new Set([...pairs.values()].map(({ id }) => id)));
  }

  function group() {
    if (!groupable) return;
    const children = siblings && siblings.type === "group" ? siblings.children : document.layers;
    const grouped = createGroup(active, children);
    if (!grouped) return;
    const insertAt = children.findLastIndex(({ id }) => active.has(id));
    if (
      applyLayers((layers) =>
        editList(layers, parentId, (items) =>
          items.flatMap((item, i) =>
            i === insertAt ? [grouped] : active.has(item.id) ? [] : [item],
          ),
        ),
      )
    )
      setSelection(new Set([grouped.id]));
  }

  function ungroup() {
    if (single?.type !== "group") return;
    const children = unwrapGroup(single, document.size);
    if (
      applyLayers((layers) =>
        editList(layers, parentId, (items) =>
          items.flatMap((item) => (item.id === single.id ? children : [item])),
        ),
      )
    )
      setSelection(new Set(children.map(({ id }) => id)));
  }

  function arrange(axis: Axis, alignment?: Alignment) {
    const entries = [...active].flatMap((key) => {
      const entry = layout.get(key);
      return entry ? [{ key, ...entry }] : [];
    });
    const bounds = entries.map(({ box }) => box);
    const deltas = alignment
      ? bounds.length === 1
        ? [positionOnArtboard(bounds[0], axis, alignment)]
        : alignBounds(bounds, axis, alignment)
      : distributeBounds(bounds, axis);
    const moves = new Map(
      entries.map(({ key, parent }, index) => [
        key,
        localDelta(
          { x: axis === "x" ? deltas[index] : 0, y: axis === "y" ? deltas[index] : 0 },
          parent,
          document.size,
        ),
      ]),
    );
    applyLayers((layers) =>
      updateLayers(layers, (layer) => {
        const delta = moves.get(layer.id);
        return delta && editable(layer) ? moveLayer(layer, delta) : layer;
      }),
    );
  }

  function positionOnArtboard(box: { x: number; y: number; width: number; height: number }, axis: Axis, alignment: Alignment) {
    const space = axis === "x" ? width - box.width : height - box.height;
    return (alignment === "start" ? 0 : alignment === "center" ? space / 2 : space) - box[axis];
  }

  function flip(axis: Axis) {
    applyLayers((layers) =>
      updateLayers(layers, (layer) => {
        const entry = layout.get(layer.id);
        if (!entry || !active.has(layer.id) || !editable(layer)) return layer;
        let center: Point | undefined;
        if (layer.type === "group") {
          const pose = composePose(entry.parent, layer, document.size);
          const pivot = localDelta(
            {
              x: entry.box.x + entry.box.width / 2 - pose.x * width,
              y: entry.box.y + entry.box.height / 2 - pose.y * height,
            },
            pose,
            document.size,
          );
          center = { x: pivot.x * width, y: pivot.y * height };
        }
        return flipLayer(layer, axis, document.size, center);
      }),
    );
  }

  function reorder(id: string, target: string) {
    const source = index.get(id);
    const destination = index.get(target);
    if (!source || !destination || source.blocked || source.parentId !== destination.parentId)
      return;
    applyLayers((layers) =>
      editList(layers, source.parentId, (items) => reorderLayers(items, id, target)),
    );
  }

  function finishTransform(transforms: ReadonlyMap<string, LayerTransform>) {
    applyLayers((layers) =>
      updateLayers(layers, (layer) => {
        const transform = transforms.get(layer.id);
        return transform && editable(layer) ? { ...layer, ...transform } : layer;
      }),
    );
  }

  function startInline(id: string) {
    const entry = index.get(id);
    if (entry && !entry.blocked && editable(entry.item) && entry.item.type === "text") {
      select(id);
      setInlineId(id);
    }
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
      history.current?.open || layoutDialog.current?.open || templates.prompt ||
      (target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable], [popover]:popover-open"))
    )
      return;
    if (event.altKey) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (key === "escape" && preview) {
      togglePreview();
      return;
    }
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
      resetViewport();
      return;
    }
    if (busy || preview) return;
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
    if (!command && active.size && (key === "delete" || key === "backspace")) {
      event.preventDefault();
      deleteSelected();
    }
    const arrows = {
      arrowleft: [-1, 0],
      arrowright: [1, 0],
      arrowup: [0, -1],
      arrowdown: [0, 1],
    } as const;
    if (!command && active.size && Object.hasOwn(arrows, key)) {
      event.preventDefault();
      const [dx, dy] = arrows[key as keyof typeof arrows];
      const distance = event.shiftKey ? 10 : 1;
      move(active, (dx * distance) / width, (dy * distance) / height);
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
          <h1>{productName || sourceName ? <bdi>{productName || sourceName}</bdi> : t("title")}</h1>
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
          <label className={styles.zoomControl}>
            <span>{t("canvasSize")}</span>{" "}
            <select className={styles.sizeSelect} value={activeFormat} disabled={!ready || busy}
              onChange={(event) => selectFormat(event.currentTarget.value)}>
              {canvasFormats.map((size) => <option key={canvasFormatId(size)} value={canvasFormatId(size)} dir="ltr">
                {formatLabel(size)}
              </option>)}
              {savedFormats.filter(({ size }) => presetTarget(size) === "custom").map(({ size }) =>
                <option key={canvasFormatId(size)} value={canvasFormatId(size)} dir="ltr">{formatLabel(size)}</option>)}
              <option value="custom">{tools("custom")}</option>
            </select>
          </label>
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
          <button type="button" className={styles.iconButton} aria-label={studio("fit")}
            title={studio("fit")} disabled={!ready} onClick={resetViewport}>
            <Scan aria-hidden="true" />
          </button>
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
          <button type="button" className={styles.button} disabled={!ready || busy || !templates.cards}
            onClick={() => { chooseTool("templates"); templates.open({ action: "save" }); }}>
            {t("saveTemplate")}
          </button>
          <button type="button" className={styles.primary} disabled={busy} popoverTarget="canvas-export">
            {t("export")}
          </button>
        </div>
      </header>
      {templates.prompt && <TemplateDialog library={templates} document={document} />}
      <dialog ref={layoutDialog} className={styles.dialog}
        aria-labelledby="canvas-layout-confirmation" onClose={() => setPendingLayout(undefined)}>
        <h2 id="canvas-layout-confirmation">{studio("replaceTitle")}</h2>
        <p className={styles.muted}>{studio("replaceHelp")}</p>
        <div className={styles.layerButtons}>
          <button type="button" className={styles.button} autoFocus onClick={() => layoutDialog.current?.close()}>
            {studio("cancel")}
          </button>
          <button type="button" className={styles.primary} disabled={!pendingLayout || busy}
            onClick={() => {
              if (pendingLayout) applyPoster(pendingLayout);
              layoutDialog.current?.close();
            }}>
            {studio("replaceAction")}
          </button>
        </div>
      </dialog>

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
        <h2>{t("export")}</h2>
        <div className={styles.controls}>
          {savedFormats.map(({ size }) => <button type="button" key={canvasFormatId(size)}
            className={styles.button} disabled={exporting || busy || exportBlocked}
            onClick={() => void exportFormat(canvasFormatId(size))}>
            {tools("download", { format: formatLabel(size) })}
          </button>)}
          {exportBlocked && <p role="status">{tools("exportApprovalRequired")}</p>}
          {exporting && <p role="status">{tools("exporting")}</p>}
          {exportError && <p role="alert" className={styles.toolError}>{tools("exportFailed")}</p>}
        </div>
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

      <div className={styles.workspace} data-preview={preview}>
        <ToolPanel
          tool={tool}
          onTool={chooseTool}
          adjustments={document.baseImage.adjustments}
          ready={ready}
          disabled={busy || !ready || pending}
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
        >
          {tool === "layouts" && palette && <PosterGallery
            size={document.size}
            kit={kit}
            copy={posterCopy}
            palette={palette}
            photo={posterPhotoSource}
            sample={posterPhoto?.sample}
            onApply={(layout) => {
              if (!document.layers.length) applyPoster(layout);
              else {
                setPendingLayout(layout);
                layoutDialog.current?.showModal();
              }
            }}
          />}
          {tool === "templates" && <TemplateLibrary library={templates} apply={templateApply} />}
          {tool === "adjust" && <CropControls base={document.baseImage} editing={cropMode}
            toggle={() => setCropMode(!cropMode)} update={updateBase} />}
          {tool === "effects" && <LightEffects insert={(effect, name) =>
            addLayers([lightEffectLayer(effect, crypto.randomUUID(), name)])} />}
          {tool === "ai" && <AiControls brushing={brushing}
            onBrush={(enabled) => { if (!enabled) clearMask(); setBrushing(enabled); }}
            hasMask={hasMask} clearMask={clearMask} provider={provider} onProvider={setProvider}
            estimates={estimates}
            submit={(operation, instruction) => {
              const payload = brushing && mask.current ? encodeMask(mask.current) : undefined;
              if (brushing && !payload) return;
              void ai.submit({ operation, instruction, provider, mask: payload });
            }} />}
          {tool === "resize" && <ResizeControls key={activeFormat} document={document} target={resizeTarget}
            onTarget={setResizeTarget} estimates={estimates} provider={provider} onProvider={setProvider}
            apply={applyFormat} updateBase={updateBase} />}
          <EditStatus status={ai.status} requestError={ai.requestError} />
          {tool === "text" && (
            <TextInserts kit={kit} onText={addText} onFont={(file) => void library.upload(file)} />
          )}
          {tool === "elements" && colors && (
            <>
              {palette && <OrnamentGallery onInsert={(kind) =>
                addLayers([insertOrnament(kind, studio(`ornaments.${kind}`), document.size, palette.accent)])} />}
              <ElementInserts
              kit={kit}
              onShape={(shape) => addLayers([insertShape(shape, kit, colors.ink, width / height)])}
              onLogo={() =>
                void library.pick("logo", (image) =>
                  addLayers([insertImage(image, "logo", document.size)]),
                )
              }
              onSticker={(key) =>
                void library.pick(
                  "sticker",
                  (image) => addLayers([insertImage(image, "sticker", document.size)]),
                  key,
                )
              }
              onUpload={(file) =>
                void library.pick(
                  "upload",
                  (image) => addLayers([insertImage(image, "sticker", document.size)]),
                  file,
                )
              }
              />
            </>
          )}
          {pending && (
            <p role="status" className={styles.muted}>
              {c("loadingLibrary")}
            </p>
          )}
          {libraryError && (
            <p role="alert" className={styles.muted}>
              {c("libraryError")}
            </p>
          )}
        </ToolPanel>
        <section
          ref={stage}
          className={styles.stage}
          aria-label={t("artboard")}
          data-panning={panTool || space}
          tabIndex={0}
        >
          {colors && viewport.width > 0 && viewport.height > 0 ? (
            <CanvasSurface
              designId={id}
              document={document}
              selected={preview ? emptySelection : active}
              onSelect={select}
              onMove={move}
              onTransform={finishTransform}
              onEditText={startInline}
              inlineItem={inlineItem}
              onFinishText={(value) => {
                if (inlineItem && value !== undefined && value !== inlineItem.text)
                  updateLayer(inlineItem.id, (layer) =>
                    layer.type === "text" ? { ...layer, text: value } : layer,
                  );
                setInlineId(undefined);
              }}
              fonts={fontState}
              scale={scale}
              viewport={viewport}
              panning={panTool || space}
              pan={pan}
              onPan={setPan}
              onZoom={changeZoom}
              accent={colors.accent}
              surface={colors.surface}
              ink={colors.ink}
              metrics={colors.metrics}
              disabled={busy || preview}
              showGuides={showGuides && !preview}
              cropMode={!preview && tool === "adjust" && cropMode}
              onReposition={!preview && ((tool === "adjust" && cropMode) || (tool === "resize" && document.baseImage.resizeMode === "crop"))
                ? ({ x, y }) => updateBase({ offsetX: x, offsetY: y }) : undefined}
              brush={!preview && tool === "ai" && brushing ? { canvas: mask, onPaint: () => setHasMask(true) } : undefined}
            />
          ) : <CanvasLoading />}
          <div className={styles.stageBar}>
            {!preview && <button type="button" className={styles.iconButton}
              aria-label={tools("safeArea")} title={tools("safeArea")}
              aria-pressed={showGuides} onClick={() => setShowGuides(!showGuides)}>
              <Focus aria-hidden="true" />
            </button>}
            <button type="button" className={styles.button} aria-pressed={preview}
              disabled={!ready || brushing}
              onClick={togglePreview}>
              {preview ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              {studio(preview ? "exitPreview" : "preview")}
            </button>
          </div>
        </section>
        <CanvasInspector
          layers={document.layers}
          selected={selected}
          onSelect={select}
          item={single}
          kit={kit}
          width={width}
          height={height}
          nested={Boolean(parentId)}
          onReorder={reorder}
          onAccess={(id, patch) => updateLayer(id, (layer) => ({ ...layer, ...patch }), true)}
          onUpdate={updateLayer}
          onText={(id, text) => updateLayer(id, (layer) =>
            layer.type === "text" ? { ...layer, text } : layer, false, `text:${id}`)}
          layerControls={
            active.size > 0 && (
              <fieldset disabled={busy} className={styles.controls}>
                <div className={styles.alignmentTools} role="group"
                  aria-label={active.size === 1 ? studio("alignToCanvas") : c("layout")}>
                  {layoutActions.map((name, index) => {
                    const Icon = layoutIcons[index];
                    const alignment = (["start", "center", "end"] as const)[index % 3];
                    return <button key={name} type="button" className={styles.iconButton}
                      aria-label={c(`layoutActions.${name}`)} title={c(`layoutActions.${name}`)}
                      onClick={() => arrange(index < 3 ? "x" : "y", alignment)}>
                      <Icon aria-hidden="true" />
                    </button>;
                  })}
                </div>
                <div className={styles.layerButtons}>
                  <button type="button" className={styles.iconButton}
                    aria-label={t("keys.delete.label")} title={t("keys.delete.label")} onClick={deleteSelected}>
                    <Trash2 aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={duplicate}
                    disabled={
                      allLayers(document.layers).length +
                        allLayers(activeEntries.map(({ item }) => item)).length >
                      100
                    }
                  >
                    {t("keys.duplicate.label")}
                  </button>
                  {groupable && (
                    <button type="button" className={styles.button} onClick={group}>
                      {c("group")}
                    </button>
                  )}
                  {single?.type === "group" && (
                    <button type="button" className={styles.button} onClick={ungroup}>
                      {c("ungroup")}
                    </button>
                  )}
                  {axes.map((axis) => (
                    <button
                      type="button"
                      key={axis}
                      className={styles.button}
                      onClick={() => flip(axis)}
                    >
                      {c(`flip.${axis}`)}
                    </button>
                  ))}
                </div>
                {active.size > 2 && (
                  <details className={styles.details}>
                    <summary>{c("layout")}</summary>
                    <div className={styles.fieldGrid}>
                      {axes.map((axis) => (
                        <button
                          type="button"
                          key={axis}
                          className={styles.button}
                          disabled={active.size < 3}
                          onClick={() => arrange(axis)}
                        >
                          {c(`distribute.${axis}`)}
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </fieldset>
            )
          }
          provenance={currentProvenance}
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
                  {item.provenance && <span className={styles.badges}>
                    <ProviderBadge provenance={item.provenance} />
                    {item.provenance.qc && t(`qc.${item.provenance.qc.status}`)}
                  </span>}
                  <QualityReasons reasons={item.provenance?.qc?.reasons} />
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
