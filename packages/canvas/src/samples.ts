import { migrateDocument, neutralAdjustments } from "./schema.ts";

// A small synthetic RGB image with no color profile, shared verbatim by the two renderers.
export const sampleSourcePng =
  "iVBORw0KGgoAAAANSUhEUgAAABIAAAAWCAIAAABCPVsWAAAAnElEQVR4nGN49fAiGYhh6Grbdfn4weunT9w+f/7+5cGp7VR/KrK2F4vrCGs70p1wqj/1wuQsCPfR/MoXi+veLW/Gp21fe/SR7gRMs98tb/6yuoMG2nBF1KDSRqzfzu+YBUcQbSs6UtAQRBuyShRtKzpS4PEG0QCPNwgXp7YVHSkQbdem59+ZXQLRBrcWnzY8CLs2/Dpx+o14RKY2AN/Qn3PnLFiLAAAAAElFTkSuQmCC";

const fixture = {
  version: 1,
  size: { width: 360, height: 450 },
  background: "#f4ede2",
  baseImage: { key: "fixtures/canvas/synthetic-ring.png", fit: "cover" },
};

export const canvasSamples = {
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
};
