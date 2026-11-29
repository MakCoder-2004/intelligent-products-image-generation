"use client";

import { bundledFaces, bundledFontUrl, customFontAlias, documentFonts } from "@ipig/canvas/fonts";
import type { CanvasDocument } from "@ipig/canvas/schema";
import { useEffect, useState } from "react";
import type { CanvasKit } from "./asset-types";

const loadedFonts = new Map<string, Promise<FontFace>>();
export type FontStatus = "loading" | "failed" | "ready";

function loadFace(alias: string, url: string, weight: string) {
  const id = `${alias}:${url}:${weight}`;
  const existing = loadedFonts.get(id);
  if (existing) return existing;
  const face = new FontFace(alias, `url(${JSON.stringify(url)})`, { weight });
  const loading = face
    .load()
    .then((font) => {
      window.document.fonts.add(font);
      return font;
    })
    .catch((error: unknown) => {
      loadedFonts.delete(id);
      throw error;
    });
  loadedFonts.set(id, loading);
  return loading;
}

export const canvasFontUrl = (id: string, key: string) =>
  `/canvas/${id}/font?${new URLSearchParams({ key })}`;

function fontFiles(
  canvas: CanvasDocument,
  resolveFont: (key: string) => string,
  preview?: CanvasKit["fonts"],
) {
  const { faces, keys } = documentFonts(canvas);
  const files = (preview ? bundledFaces : faces).map(({ alias, filename, weight }) => ({
    alias,
    url: bundledFontUrl(filename),
    weight: String(weight),
  }));
  for (const key of new Set([...keys, ...(preview?.map((item) => item.key) ?? [])])) {
    files.push({ alias: customFontAlias(key), url: resolveFont(key), weight: "400" });
  }
  return files;
}

export function loadCanvasFonts(canvas: CanvasDocument, resolveFont: (key: string) => string) {
  return Promise.all(fontFiles(canvas, resolveFont).map(({ alias, url, weight }) => loadFace(alias, url, weight)));
}

export function useFonts(
  canvas: CanvasDocument,
  resolveFont: (key: string) => string,
  preview?: CanvasKit["fonts"],
): FontStatus {
  const files = fontFiles(canvas, resolveFont, preview);
  const signature = JSON.stringify(files);
  const [state, setState] = useState<{ signature: string; success: boolean }>();
  useEffect(() => {
    let active = true;
    const requested = JSON.parse(signature) as typeof files;
    void Promise.allSettled(
      requested.map(({ alias, url, weight }) => loadFace(alias, url, weight)),
    ).then((results) => {
      if (active)
        setState({ signature, success: results.every((result) => result.status === "fulfilled") });
    });
    return () => {
      active = false;
    };
  }, [signature]);
  if (files.length === 0) return "ready";
  return state?.signature !== signature ? "loading" : state.success ? "ready" : "failed";
}
