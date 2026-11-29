"use client";

import { buildScene, loadSceneImages, type SceneImages } from "@ipig/canvas/render";
import { imageKeys, type CanvasDocument } from "@ipig/canvas/schema";
import type Konva from "konva";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Group, Layer, Rect, Stage, Transformer } from "react-konva";
import styles from "./editor.module.css";

type Point = { x: number; y: number };
type ImageState = { signature: string; images: SceneImages | null };
type ResolveUrl = (key: string) => string;

function useImages(document: CanvasDocument, resolveUrl: ResolveUrl) {
  const urls = Object.fromEntries(imageKeys(document).map((key) => [key, resolveUrl(key)]));
  const signature = JSON.stringify(urls);
  const request = useRef({ document, urls });
  request.current = { document, urls };
  const [state, setState] = useState<ImageState>();

  useEffect(() => {
    let active = true;
    const { document, urls } = request.current;
    loadSceneImages(document, async (key) => {
      const source = new Image();
      source.src = urls[key];
      await source.decode();
      return { source, width: source.naturalWidth, height: source.naturalHeight };
    }).then(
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

  return state?.signature === signature ? state.images : undefined;
}

type SceneHandle = ReturnType<typeof buildScene>;

function useScene(document: CanvasDocument, images: SceneImages | null | undefined) {
  const host = useRef<Konva.Group>(null);
  const scene = useRef<SceneHandle>(null);
  useLayoutEffect(() => {
    if (!images || !host.current) return;
    const contents = buildScene(document, images);
    host.current.add(contents.artboard);
    scene.current = contents;
    host.current.getLayer()?.batchDraw();
    return () => {
      contents.artboard.destroy();
      scene.current = null;
    };
  }, [document, images]);
  return { host, scene };
}

type SurfaceProps = {
  designId: string;
  document: CanvasDocument;
  selected: ReadonlySet<string>;
  onSelect: (id?: string, extend?: boolean) => void;
  onMove: (ids: ReadonlySet<string>, dx: number, dy: number) => void;
  scale: number;
  viewport: { width: number; height: number };
  panning: boolean;
  pan: Point;
  onPan: (pan: Point) => void;
  onZoom: (factor: number, anchor?: Point) => void;
  accent: string;
  surface: string;
  ink: string;
  disabled: boolean;
};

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
    disabled,
  } = props;
  const t = useTranslations("Canvas");
  const images = useImages(
    document,
    (key) => `/canvas/${designId}/asset?${new URLSearchParams({ key })}`,
  );
  const { host, scene } = useScene(document, images);
  const stage = useRef<Konva.Stage>(null);
  const transformer = useRef<Konva.Transformer>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  const { width, height } = document.size;

  useLayoutEffect(() => {
    const { layers } = scene.current ?? {};
    const border = transformer.current;
    if (!layers || !border) return;
    const editable = document.layers.filter((item) => !item.locked && layers.has(item.id));
    const active = editable.filter((item) => selected.has(item.id));
    border.nodes(active.map((item) => layers.get(item.id)!));
    for (const item of editable) {
      const node = layers.get(item.id)!;
      node.draggable(!panning && !disabled);
      const start = { x: item.x * width, y: item.y * height };
      node.on("click.selection tap.selection", (event) => {
        if (panning) return;
        event.cancelBubble = true;
        callbacks.current.onSelect(
          item.id,
          event.evt instanceof MouseEvent && event.evt.shiftKey,
        );
      });
      node.on("dragmove.selection", () => {
        if (!selected.has(item.id)) return;
        const dx = node.x() - start.x;
        const dy = node.y() - start.y;
        for (const other of active) {
          if (other.id !== item.id)
            layers.get(other.id)?.position({ x: other.x * width + dx, y: other.y * height + dy });
        }
        border.forceUpdate();
      });
      node.on("dragend.selection", (event) => {
        event.cancelBubble = true;
        const ids = selected.has(item.id) ? selected : new Set([item.id]);
        if (!selected.has(item.id)) callbacks.current.onSelect(item.id);
        callbacks.current.onMove(ids, (node.x() - start.x) / width, (node.y() - start.y) / height);
      });
    }
    return () => {
      border.nodes([]);
      for (const item of editable) layers.get(item.id)?.off(".selection");
    };
  }, [scene, document, images, selected, panning, disabled, width, height]);

  const x = (viewport.width - width * scale) / 2;
  const y = (viewport.height - height * scale) / 2;
  return (
    <>
      {images === undefined && (
        <p className={styles.stageMessage} role="status">
          {t("loadingImage")}
        </p>
      )}
      {images === null && (
        <p className={styles.stageMessage} role="alert">
          {t("imageError")}
        </p>
      )}
      <div className={styles.stageContents} dir="ltr">
        <Stage
          ref={stage}
          width={viewport.width}
          height={viewport.height}
          x={pan.x}
          y={pan.y}
          draggable={panning}
          onDragEnd={(event) => {
            if (stage.current && event.target === stage.current)
              props.onPan(stage.current.position());
          }}
          onClick={(event) => {
            if (event.target === stage.current && !panning) props.onSelect();
          }}
          onTap={(event) => {
            if (event.target === stage.current && !panning) props.onSelect();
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
              {images && (
                <Rect
                  x={width * 0.08}
                  y={height * 0.08}
                  width={width * 0.84}
                  height={height * 0.84}
                  stroke={accent}
                  strokeScaleEnabled={false}
                  opacity={0.5}
                  dash={[6 / scale, 4 / scale]}
                  listening={false}
                />
              )}
              <Transformer
                ref={transformer}
                rotateEnabled={false}
                resizeEnabled={false}
                listening={false}
                borderStroke={accent}
                borderStrokeWidth={1 / scale}
              />
            </Group>
          </Layer>
        </Stage>
      </div>
    </>
  );
}

export function SampleSurface({
  document,
  source,
  fileName,
}: {
  document: CanvasDocument;
  source: string;
  fileName: string;
}) {
  const t = useTranslations("Canvas");
  const images = useImages(document, () => source);
  const { host } = useScene(document, images);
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
      <button
        type="button"
        className={styles.button}
        data-testid={`download-${fileName}`}
        disabled={!images}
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
