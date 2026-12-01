"use client";

import { canvasFontStack } from "@ipig/canvas/fonts";
import { safeArea } from "@ipig/canvas/formats";
import { snapBounds, unionBounds, type Bounds, type Point } from "@ipig/canvas/layout";
import {
  buildScene,
  loadSceneImages,
  sceneImageSizes,
  type RasterSize,
  type SceneImages,
} from "@ipig/canvas/render";
import type { CanvasDocument, CanvasLayer, TextLayer } from "@ipig/canvas/schema";
import type Konva from "konva";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Group, Layer, Line, Rect, Stage, Transformer } from "react-konva";
import { canvasAssetUrl, loadCanvasImage } from "./asset-types";
import styles from "./editor.module.css";
import { containsLock, indexLayers } from "./layer-actions";
import { useFonts, type FontStatus } from "./use-fonts";
import { ArtboardGestures } from "./artboard-gestures";

type ImageState = { signature: string; images: SceneImages | null };
type ResolveUrl = (key: string, size: RasterSize) => string;

function useImages(document: CanvasDocument, resolveUrl: ResolveUrl, outputScale = 1) {
  const urls = Object.fromEntries(
    [...sceneImageSizes(document, outputScale)].map(([key, size]) => [key, resolveUrl(key, size)]),
  );
  const signature = JSON.stringify(urls);
  const request = useRef({ document, urls, outputScale });
  request.current = { document, urls, outputScale };
  const [state, setState] = useState<ImageState>();

  useEffect(() => {
    let active = true;
    const { document, urls, outputScale } = request.current;
    loadSceneImages(
      document,
      (key) => loadCanvasImage(urls[key]),
      outputScale,
    ).then(
      (images) => {
        if (active) setState({ signature, images });
      },
      () => {
        if (active) setState({ signature, images: null });
      },
    );
    return () => {
      active = false;
    };
  }, [signature]);

  if (state?.signature === signature) return state.images;
  // Keep the photo visible as overlays load or the viewport requests a larger raster.
  return state?.images?.has(document.baseImage.key) ? state.images : undefined;
}

type SceneHandle = ReturnType<typeof buildScene>;

function useScene(
  document: CanvasDocument,
  images: SceneImages | null | undefined,
  fonts: FontStatus,
  waitForFonts = false,
) {
  const host = useRef<Konva.Group>(null);
  const scene = useRef<SceneHandle>(null);
  useLayoutEffect(() => {
    if (!images || !host.current || (waitForFonts && fonts !== "ready")) return;
    const contents = buildScene(document, images);
    host.current.add(contents.artboard);
    scene.current = contents;
    host.current.getLayer()?.batchDraw();
    return () => {
      contents.artboard.destroy();
      scene.current = null;
    };
  }, [document, images, fonts, waitForFonts]);
  return { host, scene };
}

export type LayerTransform = Pick<
  CanvasLayer,
  "x" | "y" | "rotation" | "scale" | "flipX" | "flipY"
>;
type SurfaceProps = {
  designId: string;
  document: CanvasDocument;
  selected: ReadonlySet<string>;
  onSelect: (id?: string, extend?: boolean) => void;
  onMove: (ids: ReadonlySet<string>, dx: number, dy: number) => void;
  onTransform: (transforms: ReadonlyMap<string, LayerTransform>) => void;
  onEditText: (id: string) => void;
  inlineItem?: TextLayer;
  onFinishText: (value?: string) => void;
  fonts: FontStatus;
  scale: number;
  viewport: { width: number; height: number };
  panning: boolean;
  pan: Point;
  onPan: (pan: Point) => void;
  onZoom: (factor: number, anchor?: Point) => void;
  accent: string;
  surface: string;
  ink: string;
  metrics: { minimum: number; snap: number; anchor: number; turn: number };
  disabled: boolean;
  showGuides?: boolean;
  cropMode?: boolean;
  onReposition?: (offset: Point) => void;
  brush?: { canvas: RefObject<HTMLCanvasElement | null>; onPaint: () => void };
};

type Drag = {
  ids: ReadonlySet<string>;
  positions: Map<string, Point>;
  box: Bounds;
  targets: Bounds[];
  delta: Point;
  origin: Point;
};

function worldPosition(node: Konva.Group, artboard: Konva.Group) {
  return artboard.getAbsoluteTransform().copy().invert().point(node.absolutePosition());
}

function setWorldPosition(node: Konva.Group, artboard: Konva.Group, position: Point) {
  node.absolutePosition(artboard.getAbsoluteTransform().point(position));
}

export function CanvasSurface(props: SurfaceProps) {
  const {
    designId,
    document,
    selected,
    scale,
    viewport,
    panning,
    pan,
    accent,
    surface,
    ink,
    metrics,
    disabled,
    fonts,
    inlineItem,
  } = props;
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const [offset, setOffset] = useState<Point | null>(null);
  const { cropMode, brush, onReposition } = props;
  const editingBase = !!brush || !!cropMode;
  const editGesture = editingBase || !!onReposition;
  const preview = useMemo(() => {
    if (!offset && !editingBase) return document;
    return {
      ...document,
      layers: editingBase ? [] : document.layers,
      baseImage: offset ? { ...document.baseImage, offsetX: offset.x, offsetY: offset.y } : document.baseImage,
    };
  }, [document, editingBase, offset]);
  const images = useImages(
    preview,
    (key, size) => canvasAssetUrl(designId, key, size),
    Math.max(1, scale),
  );
  const { host, scene } = useScene(preview, images, fonts);
  const stage = useRef<Konva.Stage>(null);
  const transformer = useRef<Konva.Transformer>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [inlineMatrix, setInlineMatrix] = useState<string>();
  const { width, height } = document.size;
  const selectionKey = JSON.stringify([...selected]);

  useLayoutEffect(() => {
    const contents = scene.current;
    const border = transformer.current;
    if (!contents || !border) return;
    const { artboard, layers } = contents;
    const selected = new Set<string>(JSON.parse(selectionKey));
    const index = indexLayers(document.layers);
    const active = [...selected].flatMap((id) => layers.get(id) ?? []);
    border.nodes(!inlineItem && !panning && !disabled && !editGesture ? active : []);
    let drag: Drag | undefined;
    for (const [id, node] of layers) {
      const entry = index.get(id);
      if (!entry || entry.blocked || entry.item.locked) continue;
      const { item, parentId } = entry;
      const isTarget = (target: Konva.Node) => target === node;
      const selectable = !parentId || selected.has(id);
      node.draggable(selectable && !containsLock(item) && !panning && !disabled && !inlineItem && !editGesture);
      node.on("click.selection tap.selection", (event) => {
        if (!selectable || panning || disabled || editGesture) return;
        event.cancelBubble = true;
        const extend =
          event.evt instanceof MouseEvent &&
          (event.evt.shiftKey || event.evt.metaKey || event.evt.ctrlKey);
        callbacks.current.onSelect(id, extend);
      });
      if (item.type === "text")
        node.on("dblclick.selection dbltap.selection", (event) => {
          if (panning || disabled || editGesture) return;
          event.cancelBubble = true;
          callbacks.current.onEditText(id);
        });
      node.on("dragstart.selection", (event) => {
        if (!isTarget(event.target)) return;
        event.cancelBubble = true;
        // The Transformer proxies node drags to the full selection. The snapped drag
        // below owns every position until drop, so detach its proxy handlers.
        border.nodes([]);
        border.stopDrag();
        const ids = selected.has(id) ? selected : new Set([id]);
        const positions = new Map(
          [...ids].flatMap((id) => {
            const node = layers.get(id);
            return node ? [[id, worldPosition(node, artboard)] as const] : [];
          }),
        );
        // Konva starts the drag on the first pointer movement. The layer origin from
        // the document is still available through its parent at that point.
        const parent = node.getParent();
        if (!parent) return;
        const originalAbsolute = parent
          .getAbsoluteTransform()
          .point({ x: item.x * width, y: item.y * height });
        const origin = artboard.getAbsoluteTransform().copy().invert().point(originalAbsolute);
        const position = positions.get(id) ?? origin;
        positions.set(id, origin);
        const boxes = [...positions.keys()].map((layerId) => {
          const box = layers
            .get(layerId)!
            .getClientRect({ relativeTo: artboard, skipShadow: true });
          if (layerId === id)
            return { ...box, x: box.x + origin.x - position.x, y: box.y + origin.y - position.y };
          return box;
        });
        const separated = (candidate: string) => {
          for (
            let parent = index.get(candidate)?.parentId;
            parent;
            parent = index.get(parent)?.parentId
          )
            if (ids.has(parent)) return false;
          for (const id of ids)
            for (let parent = index.get(id)?.parentId; parent; parent = index.get(parent)?.parentId)
              if (parent === candidate) return false;
          return !ids.has(candidate);
        };
        drag = {
          ids,
          positions,
          box: unionBounds(boxes),
          origin,
          delta: { x: 0, y: 0 },
          targets: [
            { x: 0, y: 0, width, height },
            ...[...layers].flatMap(([key, layer]) =>
              separated(key)
                ? [layer.getClientRect({ relativeTo: artboard, skipShadow: true })]
                : [],
            ),
          ],
        };
      });
      node.on("dragmove.selection", (event) => {
        if (!isTarget(event.target) || !drag) return;
        event.cancelBubble = true;
        const cursor = worldPosition(node, artboard);
        const delta = { x: cursor.x - drag.origin.x, y: cursor.y - drag.origin.y };
        const snapped = snapBounds(
          { ...drag.box, x: drag.box.x + delta.x, y: drag.box.y + delta.y },
          drag.targets,
          metrics.snap / scale,
        );
        drag.delta = { x: delta.x + (snapped.x?.delta ?? 0), y: delta.y + (snapped.y?.delta ?? 0) };
        for (const [key, start] of drag.positions) {
          const layer = layers.get(key);
          if (layer)
            setWorldPosition(layer, artboard, {
              x: start.x + drag.delta.x,
              y: start.y + drag.delta.y,
            });
        }
        setGuides({ x: snapped.x?.guide, y: snapped.y?.guide });
      });
      node.on("dragend.selection", (event) => {
        if (!isTarget(event.target) || !drag) return;
        event.cancelBubble = true;
        const { ids, delta } = drag;
        drag = undefined;
        setGuides({});
        if (selected.has(id)) border.nodes(active);
        else callbacks.current.onSelect(id);
        callbacks.current.onMove(ids, delta.x / width, delta.y / height);
      });
    }
    return () => {
      border.nodes([]);
      for (const node of layers.values()) node.off(".selection");
    };
  }, [
    scene,
    document,
    preview,
    editGesture,
    images,
    selectionKey,
    panning,
    disabled,
    width,
    height,
    scale,
    fonts,
    inlineItem,
    metrics.snap,
  ]);

  const x = (viewport.width - width * scale) / 2;
  const y = (viewport.height - height * scale) / 2;
  const guide = safeArea(document.size);

  useLayoutEffect(() => {
    const item = inlineItem && scene.current?.layers.get(inlineItem.id);
    if (!item) return;
    const opacity = item.opacity();
    item.opacity(0);
    setInlineMatrix(`matrix(${item.getAbsoluteTransform().getMatrix().join(",")})`);
    item.getLayer()?.batchDraw();
    return () => {
      item.opacity(opacity);
    };
  }, [inlineItem, scene, document, images, fonts, x, y, pan.x, pan.y, scale]);

  function commitTransform() {
    const nodes = transformer.current?.nodes() ?? [];
    const layers = scene.current?.layers;
    const transforms = new Map<string, LayerTransform>();
    for (const id of selected) {
      const node = layers?.get(id);
      if (!node || !nodes.includes(node)) continue;
      transforms.set(id, {
        x: Math.max(-4, Math.min(4, node.x() / width)),
        y: Math.max(-4, Math.min(4, node.y() / height)),
        scale: Math.max(0.01, Math.min(100, Math.abs(node.scaleX()))),
        rotation: node.rotation() % 360,
        flipX: node.scaleX() < 0,
        flipY: node.scaleY() < 0,
      });
    }
    if (transforms.size) props.onTransform(transforms);
  }

  return (
    <>
      <div className={styles.stageContents} dir="ltr">
        <Stage
          ref={stage}
          width={viewport.width}
          height={viewport.height}
          x={pan.x}
          y={pan.y}
          draggable={panning && !inlineItem}
          onDragEnd={(event) => {
            if (stage.current && event.target === stage.current)
              props.onPan(stage.current.position());
          }}
          onClick={(event) => {
            if (event.target === stage.current && !panning && !disabled) props.onSelect();
          }}
          onTap={(event) => {
            if (event.target === stage.current && !panning && !disabled) props.onSelect();
          }}
          onWheel={(event) => {
            if (!(event.evt.ctrlKey || event.evt.metaKey) || !stage.current) return;
            event.evt.preventDefault();
            props.onZoom(
              event.evt.deltaY < 0 ? 1.2 : 1 / 1.2,
              stage.current.getPointerPosition() ?? undefined,
            );
          }}
        >
          <Layer>
            <Group x={x} y={y} scaleX={scale} scaleY={scale}>
              {images && (
                <Rect
                  width={width}
                  height={height}
                  fill={surface}
                  shadowColor={ink}
                  shadowBlur={30}
                  shadowOffsetY={12}
                  shadowOpacity={0.12}
                  listening={false}
                />
              )}
              <Group ref={host} />
              {images && !editingBase && props.showGuides && (
                <Rect
                  {...guide}
                  stroke={accent}
                  strokeScaleEnabled={false}
                  opacity={0.5}
                  dash={[metrics.snap / scale, metrics.minimum / scale]}
                  listening={false}
                />
              )}
              {guides.x !== undefined && (
                <Line
                  points={[guides.x, 0, guides.x, height]}
                  stroke={accent}
                  strokeWidth={1 / scale}
                  listening={false}
                />
              )}
              {guides.y !== undefined && (
                <Line
                  points={[0, guides.y, width, guides.y]}
                  stroke={accent}
                  strokeWidth={1 / scale}
                  listening={false}
                />
              )}
              <Transformer
                ref={transformer}
                rotateEnabled
                resizeEnabled
                keepRatio
                centeredScaling={false}
                shiftBehavior="none"
                flipEnabled={false}
                enabledAnchors={["top-left", "top-right", "bottom-left", "bottom-right"]}
                onTransformEnd={commitTransform}
                boundBoxFunc={(old, box) =>
                  box.width > metrics.minimum && box.height > metrics.minimum ? box : old
                }
                borderStroke={accent}
                anchorStroke={accent}
                anchorFill={surface}
                anchorSize={metrics.anchor / scale}
                anchorStrokeWidth={1 / scale}
                borderStrokeWidth={1 / scale}
                rotateAnchorOffset={metrics.turn / scale}
              />
            </Group>
          </Layer>
        </Stage>
        {images && editGesture && (
          <ArtboardGestures
            position={{ x: x + pan.x, y: y + pan.y }}
            size={{ width: width * scale, height: height * scale }}
            accent={accent}
            brush={brush}
            reposition={onReposition && {
              offset: { x: document.baseImage.offsetX, y: document.baseImage.offsetY },
              onMove: setOffset,
              onFinish: (point) => { onReposition(point); setOffset(null); },
            }}
            disabled={disabled || panning}
          />
        )}
        {inlineItem && inlineMatrix && (
          <InlineText
            key={inlineItem.id}
            item={inlineItem}
            width={width}
            height={height}
            matrix={inlineMatrix}
            onFinish={props.onFinishText}
          />
        )}
      </div>
      {(images === undefined || fonts === "loading") && (
        <p className={styles.stageMessage} role="status">
          {fonts === "loading" ? c("loadingFonts") : t("loadingImage")}
        </p>
      )}
      {(images === null || fonts === "failed") && (
        <p className={styles.stageMessage} role="alert">
          {images === null ? t("imageError") : c("fontFallback")}
        </p>
      )}
    </>
  );
}

function InlineText({
  item,
  width,
  height,
  matrix,
  onFinish,
}: {
  item: TextLayer;
  width: number;
  height: number;
  matrix: string;
  onFinish: (text?: string) => void;
}) {
  const c = useTranslations("Canvas.content");
  const input = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef(false);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  const paint: CSSProperties = {
    fontFamily: canvasFontStack(item),
    fontWeight: item.weight,
    fontSize: item.fontSize * width,
    lineHeight: item.lineHeight,
    color: item.color,
    textAlign: item.align,
  };
  return (
    <div
      className={styles.inlineText}
      style={{
        transform: matrix,
        inlineSize: item.width * width,
        minBlockSize: item.height * height,
      }}
    >
      <textarea
        ref={input}
        aria-label={c("inlineText")}
        dir={item.direction}
        style={paint}
        defaultValue={item.text}
        maxLength={2000}
        onBlur={(event) => onFinish(cancel.current ? undefined : event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" ||
            (event.key === "Enter" && (event.ctrlKey || event.metaKey))
          ) {
            event.preventDefault();
            cancel.current = event.key === "Escape";
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

export function SampleSurface({
  document,
  sources,
  fontSources,
  fileName,
}: {
  document: CanvasDocument;
  sources: Record<string, string>;
  fontSources: Record<string, string>;
  fileName: string;
}) {
  const t = useTranslations("Canvas");
  const c = useTranslations("Canvas.content");
  const images = useImages(document, (key) => sources[key]);
  const fonts = useFonts(document, (key) => fontSources[key]);
  const { host } = useScene(document, images, fonts, true);
  const stage = useRef<Konva.Stage>(null);
  return (
    <>
      <div dir="ltr" className={styles.sampleArtboard}>
        <Stage ref={stage} {...document.size}>
          <Layer>
            <Group ref={host} />
          </Layer>
        </Stage>
      </div>
      {images === null && <p role="alert">{t("imageError")}</p>}
      {fonts === "failed" && <p role="alert">{c("fontError")}</p>}
      <button
        type="button"
        className={styles.button}
        data-testid={`download-${fileName}`}
        disabled={!images || fonts !== "ready"}
        onClick={() => {
          if (!stage.current) return;
          const anchor = window.document.createElement("a");
          anchor.download = fileName;
          anchor.href = stage.current.toDataURL({
            ...document.size,
            pixelRatio: 1,
            mimeType: "image/png",
          });
          anchor.click();
        }}
      >
        {t("dev.download")}
      </button>
    </>
  );
}
