"use client";

import type { Point } from "@ipig/canvas/layout";
import { useRef, type CSSProperties, type PointerEvent, type RefObject } from "react";
import styles from "./editor.module.css";

type Gesture = {
  left: number;
  top: number;
  width: number;
  height: number;
  origin: Point;
  previous: Point;
};

export const clampOffset = (value: number) => Math.min(1, Math.max(-1, value));

export function ArtboardGestures({
  position,
  size,
  accent,
  brush,
  reposition,
  disabled,
}: {
  position: Point;
  size: { width: number; height: number };
  accent: string;
  brush?: { canvas: RefObject<HTMLCanvasElement | null>; onPaint: () => void };
  reposition?: {
    offset: Point;
    onMove: (point: Point | null) => void;
    onFinish: (point: Point) => void;
  };
  disabled: boolean;
}) {
  const gesture = useRef<Gesture>(null);
  const style: CSSProperties = {
    insetInlineStart: position.x,
    insetBlockStart: position.y,
    inlineSize: size.width,
    blockSize: size.height,
    pointerEvents: disabled ? "none" : undefined,
  };
  const maxSide = Math.max(size.width, size.height);
  const width = Math.max(1, Math.round((640 * size.width) / maxSide));
  const height = Math.max(1, Math.round((640 * size.height) / maxSide));
  function coordinates(event: PointerEvent, state: Gesture) {
    return {
      x: (event.clientX - state.left) / state.width,
      y: (event.clientY - state.top) / state.height,
    };
  }
  function paint(a: Point, b: Point, canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d");
    if (!context) return;
    context.lineCap = "round";
    context.lineWidth = Math.max(2, Math.min(width, height) * 0.075);
    context.strokeStyle = accent;
    context.fillStyle = accent;
    context.beginPath();
    if (a.x === b.x && a.y === b.y) {
      context.arc(b.x * width, b.y * height, context.lineWidth / 2, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.moveTo(a.x * width, a.y * height);
      context.lineTo(b.x * width, b.y * height);
      context.stroke();
    }
    brush?.onPaint();
  }
  function start(event: PointerEvent<HTMLElement>) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    const element = event.currentTarget;
    const bounds = element.getBoundingClientRect();
    const state = {
      left: bounds.left,
      top: bounds.top,
      width: bounds.width,
      height: bounds.height,
      origin: { x: 0, y: 0 },
      previous: { x: 0, y: 0 },
    };
    const point = coordinates(event, state);
    gesture.current = { ...state, origin: point, previous: point };
    element.setPointerCapture(event.pointerId);
    if (brush?.canvas.current) paint(point, point, brush.canvas.current);
  }
  function move(event: PointerEvent<HTMLElement>, done: boolean) {
    const state = gesture.current;
    if (!state || !event.isPrimary) return;
    const point = coordinates(event, state);
    if (brush?.canvas.current) paint(state.previous, point, brush.canvas.current);
    if (reposition) {
      const offset = {
        x: clampOffset(reposition.offset.x + point.x - state.origin.x),
        y: clampOffset(reposition.offset.y + point.y - state.origin.y),
      };
      if (done) reposition.onFinish(offset);
      else reposition.onMove(offset);
    }
    state.previous = point;
    if (done) gesture.current = null;
  }
  const events = {
    onPointerDown: start,
    onPointerMove: (event: PointerEvent<HTMLElement>) => move(event, false),
    onPointerUp: (event: PointerEvent<HTMLElement>) => move(event, true),
    onLostPointerCapture: () => {
      gesture.current = null;
      reposition?.onMove(null);
    },
  };
  return brush ? (
    <canvas
      ref={brush.canvas}
      width={width}
      height={height}
      style={style}
      className={styles.maskBrush}
      aria-hidden="true"
      {...events}
    />
  ) : (
    <div style={style} className={styles.reposition} aria-hidden="true" {...events} />
  );
}

export function encodeMask(painting: HTMLCanvasElement) {
  const mask = window.document.createElement("canvas");
  mask.width = painting.width;
  mask.height = painting.height;
  const context = mask.getContext("2d");
  if (!context) return;
  context.fillRect(0, 0, mask.width, mask.height);
  context.globalCompositeOperation = "destination-out";
  context.drawImage(painting, 0, 0);
  return mask.toDataURL("image/png").split(",")[1];
}
