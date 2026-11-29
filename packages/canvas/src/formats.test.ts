import { describe, expect, it } from "vitest";
import { baseImageGeometry } from "./base-image.ts";
import {
  availableFormats,
  canvasFormats,
  resizeCanvas,
  safeArea,
  switchCanvasFormat,
} from "./formats.ts";
import { canvasDocumentSchema, createBaseDocument, migrateDocument } from "./schema.ts";

const base = migrateDocument({
  ...createBaseDocument("sample/products/ring.png"),
  layers: [
    {
      id: "title",
      type: "text",
      x: 0.11,
      y: 0.08,
      width: 0.65,
      height: 0.1,
      fontSize: 0.05,
      text: "خاتم",
      fontFamily: "Tajawal",
      direction: "rtl",
      color: "#222222",
      rotation: 12,
    },
    {
      id: "logo",
      type: "logo",
      x: 0.8,
      y: 0.85,
      width: 0.12,
      height: 0.07,
      key: "sample/canvas-logos/logo.png",
    },
    {
      id: "center",
      type: "shape",
      shape: "ellipse",
      color: "#ffffff",
      x: 0.45,
      y: 0.4,
      width: 0.1,
      height: 0.2,
    },
  ],
});

describe("canvas image geometry and format variants", () => {
  it("anchors text and logos to Story safe-area edges and preserves relative central placement", () => {
    const story = resizeCanvas(base, canvasFormats[2], "crop", base.background);
    const [title, logo, center] = story.layers;
    const safe = safeArea(story.size);
    expect(title.y * story.size.height).toBeCloseTo(safe.y);
    expect((logo.y + logo.height) * story.size.height).toBeCloseTo(safe.y + safe.height);
    expect((logo.x + logo.width) * story.size.width).toBeCloseTo(safe.x + safe.width);
    expect(center.y + center.height / 2).toBeCloseTo(0.5);
    expect(title.rotation).toBe(12);
    expect(logo.width).toBeCloseTo(base.layers[1].width);
  });

  it("preserves the artboard margin of text outside the source safe area", () => {
    const title = { ...base.layers[0], y: 0.02 };
    const story = resizeCanvas({ ...base, layers: [title] }, canvasFormats[2], "crop", base.background);
    expect(story.layers[0].y * story.size.height).toBeCloseTo(title.y * base.size.height);
  });

  it("keeps physical aspect ratios and persists independent documents through a format round trip", () => {
    const square = resizeCanvas(base, canvasFormats[1], "color", "#334455");
    const story = resizeCanvas(square, canvasFormats[2], "blur", square.background);
    const loaded = canvasDocumentSchema.parse(story);
    const saved = loaded.formats.find(({ size }) => size.height === 1350)!;
    const original = switchCanvasFormat(loaded, saved);
    expect(original.layers).toEqual(base.layers);
    expect(original.background).toBe(base.background);
    expect(availableFormats(original).map(({ size }) => size.height)).toEqual([1350, 1920, 1080]);
    const logo = square.layers[1];
    const before = base.layers[1];
    expect((logo.width * square.size.width) / (logo.height * square.size.height)).toBeCloseTo(
      (before.width * base.size.width) / (before.height * base.size.height),
    );
    expect(loaded.formats.find(({ size }) => size.height === 1080)?.background).toBe("#334455");
  });

  it("fits a rotated crop using the post-rotation aspect and stores positioning independently", () => {
    const geometry = baseImageGeometry(
      { width: 100, height: 200 },
      { width: 400, height: 200 },
      {
        ...base.baseImage,
        fit: "contain",
        crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
        rotation: 90,
        zoom: 2,
        offsetX: 0.1,
        offsetY: -0.2,
      },
    );
    expect(geometry).toEqual({
      x: 60,
      y: 60,
      width: 250,
      height: 200,
      crop: { x: 100, y: 20, width: 200, height: 160 },
    });
  });

  it.each([
    { zoom: 1, x: 100, y: 125, width: 250, height: 200 },
    { zoom: 2, x: 200, y: 0, width: 500, height: 400 },
  ])("clamps rotated cover offsets to the crop overhang at zoom $zoom", ({ zoom, ...expected }) => {
    const geometry = baseImageGeometry(
      { width: 200, height: 250 },
      { width: 400, height: 200 },
      {
        ...base.baseImage,
        fit: "cover",
        crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 },
        rotation: 90,
        zoom,
        offsetX: 1,
        offsetY: -1,
      },
    );
    expect(geometry).toMatchObject(expected);
  });
});
