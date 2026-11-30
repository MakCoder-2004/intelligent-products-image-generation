import { lightEffectLayer } from "./effects.ts";
import { canvasFormats, resizeCanvas } from "./formats.ts";
import { effectBlendModeSchema, lightEffectSchema, migrateDocument, neutralAdjustments, type CanvasDocument, type ImageAdjustments } from "./schema.ts";
import { createTemplate, fillTemplate } from "./templates.ts";

// A small synthetic RGB image with no color profile, shared verbatim by the two renderers.
export const sampleSourcePng =
  "iVBORw0KGgoAAAANSUhEUgAAABIAAAAWCAIAAABCPVsWAAAAnElEQVR4nGN49fAiGYhh6Grbdfn4weunT9w+f/7+5cGp7VR/KrK2F4vrCGs70p1wqj/1wuQsCPfR/MoXi+veLW/Gp21fe/SR7gRMs98tb/6yuoMG2nBF1KDSRqzfzu+YBUcQbSs6UtAQRBuyShRtKzpS4PEG0QCPNwgXp7YVHSkQbdem59+ZXQLRBrcWnzY8CLs2/Dpx+o14RKY2AN/Qn3PnLFiLAAAAAElFTkSuQmCC";
export const sampleStickerKey = "fixtures/canvas/sharp-sticker.svg";
export const sampleFontKey = "fixtures/brand-assets/custom-arabic/originals/Tajawal.woff2";
export const sampleFontFile = "tajawal-arabic-400-normal.woff2";

export function sampleSticker(size: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="11" fill="#f4ede2"/>
    <path d="M12 2 22 12 12 22 2 12Z M12 5 5 12 12 19 19 12Z" fill="#263e37"/>
    <path d="M4 12h16m-8-8v16" stroke="#263e37" stroke-width=".13"/>
  </svg>`;
}

const fixture = {
  version: 1,
  size: { width: 360, height: 450 },
  background: "#f4ede2",
  baseImage: { key: "fixtures/canvas/synthetic-ring.png", fit: "cover" },
};

const originalSamples = {
  "arabic-text": migrateDocument({
    ...fixture,
    layers: [
      {
        id: "ar",
        type: "text",
        x: 0.08,
        y: 0.08,
        width: 0.84,
        height: 0.16,
        fontFamily: "Arial",
        fontSize: 0.105,
        text: "موسم جديد",
        direction: "rtl",
        weight: "bold",
        color: "#263e37",
      },
      {
        id: "mixed",
        type: "text",
        x: 0.08,
        y: 0.84,
        width: 0.84,
        height: 0.12,
        fontFamily: "Arial",
        fontSize: 0.07,
        text: "الخاتم 24K",
        direction: "rtl",
        align: "center",
        color: "#263e37",
      },
    ],
  }),
  "adjustments-and-blend": migrateDocument({
    ...fixture,
    baseImage: {
      ...fixture.baseImage,
      adjustments: {
        ...neutralAdjustments,
        contrast: 17,
        saturation: -28,
        warmth: 12,
        highlights: -19,
        vignette: 45,
      },
    },
    layers: [
      {
        id: "shade",
        type: "shape",
        shape: "rectangle",
        x: 0.08,
        y: 0.08,
        width: 0.43,
        height: 0.65,
        color: "#556778",
        rotation: -7,
        opacity: 0.55,
        blendMode: "multiply",
      },
      {
        id: "light",
        type: "effect",
        x: 0.25,
        y: 0.15,
        width: 0.7,
        height: 0.75,
        color: "#ffddae",
        edgeColor: "#ffddae00",
        opacity: 0.63,
        blendMode: "screen",
      },
    ],
  }),
  "canvas-content": migrateDocument({
    ...fixture,
    size: { width: 1080, height: 1350 },
    layers: [
      {
        id: "hidden",
        type: "shape",
        shape: "rectangle",
        hidden: true,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        color: "#ff00ff",
      },
      {
        id: "joining",
        type: "text",
        x: 0.08,
        y: 0.07,
        width: 0.84,
        height: 0.15,
        text: "مَجموعة الخواتم الجديدة",
        fontFamily: "Tajawal",
        fontKey: sampleFontKey,
        direction: "rtl",
        color: "#263e37",
        fontSize: 0.081,
        letterSpacing: 0.003,
        locked: true,
      },
      {
        id: "bidi",
        type: "text",
        x: 0.08,
        y: 0.28,
        width: 0.84,
        height: 0.15,
        text: "خاتم (Studio 24K) ذهب",
        fontFamily: "Cairo",
        direction: "rtl",
        fontSize: 0.066,
        color: "#263e37",
        weight: "bold",
        letterSpacing: 0.002,
        gradient: {
          angle: 0,
          stops: [
            { offset: 0, color: "#263e37" },
            { offset: 1, color: "#985d24" },
          ],
        },
      },
      {
        id: "arc",
        type: "text",
        x: 0.08,
        y: 0.48,
        width: 0.84,
        height: 0.2,
        text: "خاتم",
        fontFamily: "Noto Naskh Arabic",
        direction: "rtl",
        align: "center",
        fontSize: 0.135,
        color: "#263e37",
        gradient: {
          angle: 0,
          stops: [
            { offset: 0, color: "#263e37" },
            { offset: 1, color: "#985d24" },
          ],
        },
        curve: { radius: 0.11, angle: 155 },
      },
      {
        id: "frame",
        type: "shape",
        shape: "frame",
        placeholderKey: sampleStickerKey,
        x: 0.37,
        y: 0.74,
        width: 0.26,
        height: 0.208,
        color: "#f6e5cd",
        stroke: "#985d24",
        strokeWidth: 0.003,
        radius: 0.023,
      },
    ],
  }),
};

const filterValues: ImageAdjustments = {
  exposure: 36, brightness: -25, contrast: 40, highlights: -30,
  shadows: 50, warmth: 48, saturation: -40, vignette: 75,
};
const filters = Object.fromEntries(
  (Object.entries(filterValues) as [keyof ImageAdjustments, number][]).map(([filter, value]) =>
    [`adjustment-${filter}`, migrateDocument({
      ...fixture, baseImage: { ...fixture.baseImage, adjustments: { ...neutralAdjustments, [filter]: value } },
      layers: [],
    })]),
);

const effectLayers = lightEffectSchema.options.flatMap((effect, row) =>
  (["source-over", ...effectBlendModeSchema.options] as const).map((blendMode, column) => ({
    ...lightEffectLayer(effect, `${effect}-${blendMode}`),
    x: 0.015 + column * 0.2, y: 0.015 + row * 0.2, width: 0.17, height: 0.17,
    scale: effect === "sparkle" ? 0.76 : 1, rotation: effect === "leak" ? 12 : 0, blendMode,
  })),
);

const anchored = migrateDocument({
  ...fixture,
  size: canvasFormats[0],
  layers: [
    originalSamples["arabic-text"].layers[0],
    { id: "logo", type: "logo", key: sampleStickerKey, x: 0.8, y: 0.83, width: 0.12, height: 0.09 },
  ],
});

export const templateSample = fillTemplate(createTemplate(migrateDocument({
  ...fixture,
  size: canvasFormats[0],
  layers: originalSamples["arabic-text"].layers.map((layer, index) => ({
    ...layer, y: index === 0 ? 0.16 : 0.82, fontFamily: "Tajawal",
  })),
}), {
  "1080x1350": [
    { layerId: "ar", field: "productName", locale: "ar" },
    { layerId: "mixed", field: "productName", locale: "en" },
  ],
}), fixture.baseImage.key, { nameAr: "خاتم ذهبي", nameEn: "Gold ring" });

export const canvasSamples: Record<string, CanvasDocument> = {
  ...originalSamples,
  ...filters,
  "base-transforms": migrateDocument({
    ...fixture,
    baseImage: {
      ...fixture.baseImage, crop: { x: 0.15, y: 0.05, width: 0.56, height: 0.74 },
      rotation: 90, flipX: true, flipY: true, zoom: 1.1, offsetX: 0.06, offsetY: -0.05,
      adjustments: { ...neutralAdjustments, warmth: 16, vignette: 28 },
    },
    layers: [],
  }),
  "light-effects": migrateDocument({ ...fixture, layers: effectLayers }),
  "square-reflow": resizeCanvas(anchored, canvasFormats[1], "color", fixture.background),
  "story-reflow": resizeCanvas(anchored, canvasFormats[2], "blur", fixture.background),
  "template-full-resolution": templateSample,
};
