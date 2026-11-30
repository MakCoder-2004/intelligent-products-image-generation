import { isHidden, type CanvasDocument, type CanvasLayer, type TextLayer } from "./schema.ts";

export const bundledFonts = [
  { family: "Cairo", id: "cairo", subset: "arabic" },
  { family: "Tajawal", id: "tajawal", subset: "arabic" },
  { family: "Noto Naskh Arabic", id: "noto-naskh-arabic", subset: "arabic" },
  { family: "Inter", id: "inter", subset: "latin" },
  { family: "Playfair Display", id: "playfair-display", subset: "latin" },
  { family: "Montserrat", id: "montserrat", subset: "latin" },
] as const;

export const bundledFaces = bundledFonts.flatMap(({ family, id, subset }) =>
  ([400, 700] as const).map((weight) => ({
    family,
    weight,
    alias: `Canvas-${id}`,
    filename: `${id}-${subset}-${weight}-normal.woff2`,
    package: `@fontsource/${id}`,
  })),
);

export const bundledFontUrl = (filename: string) => `/canvas-fonts/${filename}`;

// Uploaded files have stable, unique storage IDs even when two fonts share a display name.
export function customFontAlias(key: string) {
  return `CanvasAsset-${(key.split("/").at(-3) ?? key).replace(/[^a-z0-9-]/gi, "-").slice(0, 40)}`;
}

export function canvasFontStack(layer: Pick<TextLayer, "fontKey" | "fontFamily">) {
  const bundled = bundledFaces.find((face) => face.family === layer.fontFamily);
  if (!layer.fontKey && !bundled) return layer.fontFamily;
  const family = layer.fontKey ? customFontAlias(layer.fontKey) : bundled?.alias;
  return [...new Set([family, "Canvas-inter", "Canvas-noto-naskh-arabic", "sans-serif"])].join(
    ", ",
  );
}

export function documentFonts(document: Pick<CanvasDocument, "layers">) {
  const families = new Set<string>();
  const keys = new Set<string>();
  function visit(items: CanvasLayer[]) {
    for (const item of items) {
      if (isHidden(item)) continue;
      if (item.type === "group") visit(item.children);
      if (item.type !== "text") continue;
      if (item.fontKey) keys.add(item.fontKey);
      else if (bundledFonts.some((font) => font.family === item.fontFamily))
        families.add(item.fontFamily);
    }
  }
  visit(document.layers);
  if (families.size || keys.size) {
    families.add("Inter");
    families.add("Noto Naskh Arabic");
  }
  return { faces: bundledFaces.filter((face) => families.has(face.family)), keys: [...keys] };
}
