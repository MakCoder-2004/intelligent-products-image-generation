import { describe, expect, it } from "vitest";
import {
  createBaseDocument,
  fullImageCrop,
  documentFontKeys,
  imageKeys,
  migrateDocument,
  neutralAdjustments,
} from "./schema.ts";

const key = "demo/products/1/originals/photo.png";
const text = {
  id: "heading",
  type: "text",
  text: "موسم جديد",
  direction: "rtl",
  x: 0.1,
  y: 0.2,
  width: 0.8,
  height: 0.2,
  fontSize: 0.08,
  fontFamily: "Arial",
  color: "#223344",
};
const base = {
  version: 1,
  size: { width: 1080, height: 1350 },
  baseImage: { key },
  layers: [text],
};

describe("canvas documents", () => {
  it("migrates v1 input into a normalized document and preserves Arabic content", () => {
    const document = migrateDocument(base);
    expect(document.baseImage).toEqual({
      key, fit: "contain", adjustments: neutralAdjustments, crop: fullImageCrop, rotation: 0,
      flipX: false, flipY: false, zoom: 1, offsetX: 0, offsetY: 0,
    });
    expect(document.formats).toEqual([]);
    expect(document.layers[0]).toMatchObject({
      ...text,
      visible: true,
      hidden: false,
      locked: false,
      flipX: false,
      flipY: false,
      opacity: 1,
      lineHeight: 1.2,
      letterSpacing: 0,
      shadow: null,
      outline: null,
      gradient: null,
      curve: { radius: 0.25, angle: 0 },
    });
    expect(migrateDocument(document)).toEqual(document);
    expect(createBaseDocument(key).layers).toEqual([]);
  });

  it("round-trips all editable text styles, shapes, images and group state", () => {
    const fontKey = "demo/brand-assets/custom/originals/body.woff2";
    const sticker = "demo/canvas-stickers/sticker/originals/star.svg";
    const styled = {
      ...text,
      name: "Heading",
      fontKey,
      weight: "bold",
      align: "center",
      lineHeight: 1.35,
      letterSpacing: 0.004,
      opacity: 0.81,
      flipX: true,
      flipY: true,
      scale: 1.4,
      rotation: -10,
      shadow: { color: "#334455", opacity: 0.7, blur: 0.01, x: -0.02, y: 0.03 },
      outline: { color: "#ffffff", width: 0.002 },
      gradient: {
        angle: 45,
        stops: [
          { offset: 0.2, color: "#001122" },
          { offset: 0.9, color: "#334455" },
        ],
      },
      curve: { radius: 0.4, angle: 90 },
    };
    const group = {
      id: "group",
      type: "group",
      x: 0.1,
      y: 0.2,
      width: 0.8,
      height: 0.6,
      locked: true,
      hidden: true,
      children: [
        styled,
        {
          id: "frame",
          type: "shape",
          shape: "frame",
          color: "#ffffff",
          stroke: "#223344",
          strokeWidth: 0.004,
          radius: 0.02,
          opacity: 0.75,
          x: 0,
          y: 0,
          width: 0.1,
          height: 0.2,
          placeholderKey: sticker,
        },
      ],
    };
    const saved = migrateDocument({ ...base, layers: [group] });
    expect(saved.layers[0]).toMatchObject(group);
    expect(migrateDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(imageKeys(saved)).toEqual([key, sticker]);
    expect(documentFontKeys(saved)).toEqual([fontKey]);
    expect(() => migrateDocument({ ...base, layers: [group, styled] })).toThrow();
  });

  it.each([
    { version: 0 },
    { version: 2 },
    { size: { width: 0, height: 1350 } },
    { baseImage: { key: "demo/../private/photo" } },
    { baseImage: { key, adjustments: { ...neutralAdjustments, saturation: 101 } } },
    { layers: [{ ...text, width: 0 }] },
    { layers: [{ ...text, type: "unknown" }] },
    { layers: [{ ...text, blendMode: "invalid" }] },
    { layers: [text, text] },
  ])("rejects invalid input %j", (patch) => {
    expect(() => migrateDocument({ ...base, ...patch })).toThrow();
  });
});
