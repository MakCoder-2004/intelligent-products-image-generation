import { describe, expect, it } from "vitest";
import { createBaseDocument, migrateDocument, neutralAdjustments } from "./schema.ts";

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
    expect(document.baseImage).toEqual({ key, fit: "contain", adjustments: neutralAdjustments });
    expect(document.layers[0]).toMatchObject({ ...text, visible: true, opacity: 1 });
    expect(migrateDocument(document)).toEqual(document);
    expect(createBaseDocument(key).layers).toEqual([]);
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
