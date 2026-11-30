import "konva/napi-backend";
import { describe, expect, it } from "vitest";
import { registerDocumentFonts } from "./font-node.ts";
import { layerLayout } from "./layout.ts";
import { availableFormats, resizeCanvas, safeArea } from "./formats.ts";
import { renderedLayerBounds } from "./render.ts";
import { canvasDocumentSchema } from "./schema.ts";
import { createTemplate, fillTemplate, migrateTemplate, placeholderValue } from "./templates.ts";
import sharp from "sharp";

const key = "brand/attempts/image.png";
const document = canvasDocumentSchema.parse({
  version: 1,
  size: { width: 1080, height: 1350 },
  baseImage: { key },
  layers: [
    {
      id: "ar",
      type: "text",
      x: 0.3,
      y: 0.4,
      width: 0.4,
      height: 0.12,
      text: "Name",
      fontFamily: "Tajawal",
      fontSize: 0.05,
      color: "#151515",
      rotation: 5,
    },
    {
      id: "en",
      type: "text",
      x: 0.15,
      y: 0.83,
      width: 0.7,
      height: 0.08,
      text: "Name",
      fontFamily: "Tajawal",
      fontSize: 0.05,
      color: "#151515",
    },
    {
      id: "price",
      type: "text",
      x: 0.12,
      y: 0.1,
      width: 0.4,
      height: 0.08,
      text: "Price",
      fontFamily: "Tajawal",
      fontSize: 0.05,
      color: "#151515",
    },
    {
      id: "logo",
      type: "logo",
      x: 0.45,
      y: 0.5,
      width: 0.1,
      height: 0.1,
      key: "brand/logos/logo.png",
    },
  ],
});

const bindings = {
  "1080x1350": [
    { layerId: "ar", field: "productName", locale: "ar" },
    { layerId: "en", field: "productName", locale: "en" },
    { layerId: "price", field: "price", locale: "ar" },
  ],
} as const;

describe("template documents", () => {
  it("keeps each format and validates versioned bindings without keeping the source key", () => {
    const resized = resizeCanvas(
      document,
      { width: 1080, height: 1080 },
      "color",
      document.background,
    );
    const template = createTemplate(resized, { "1080x1350": [...bindings["1080x1350"]] });
    expect(template.formats).toHaveLength(2);
    expect(JSON.stringify(template)).not.toContain(key);
    expect(migrateTemplate(template)).toEqual(template);
    const [square, portrait] = template.formats;
    expect(() => migrateTemplate({ ...template, version: 9 })).toThrow(
      "Unsupported canvas template version",
    );
    expect(() => migrateTemplate({ ...template, formats: [square, square] })).toThrow();
    for (const binding of [
      { ...portrait.bindings[0], layerId: "logo" },
      { ...portrait.bindings[0], field: "discount" },
      { ...portrait.bindings[0], locale: "fr" },
      portrait.bindings[0],
    ]) {
      expect(() =>
        migrateTemplate({
          ...template,
          formats: [square, { ...portrait, bindings: [...portrait.bindings, binding] }],
        }),
      ).toThrow();
    }
  });

  it("fills the requested language, formats currency and hides missing values", () => {
    const template = createTemplate(document, { "1080x1350": [...bindings["1080x1350"]] });
    const output = fillTemplate(template, "brand/attempts/next.png", {
      nameAr: "خاتم",
      nameEn: "Ring",
    });
    expect(output.baseImage.key).toBe("brand/attempts/next.png");
    expect(output.layers.slice(0, 3)).toMatchObject([
      { text: "خاتم", direction: "rtl" },
      { text: "Ring", direction: "ltr" },
      { text: "", hidden: true },
    ]);
    const value = {
      price: "42.50",
      currency: "USD",
      category: { nameAr: "اسوره", nameEn: "Bangle" },
    };
    expect(placeholderValue({ layerId: "price", field: "price", locale: "en" }, value)).toBe(
      "$42.50",
    );
    expect(
      placeholderValue({ layerId: "price", field: "price", locale: "ar" }, { price: "0" }),
    ).toBe(new Intl.NumberFormat("ar").format(0));
    expect(placeholderValue({ layerId: "category", field: "category", locale: "ar" }, value)).toBe(
      "اسوره",
    );
  });

  it("hides a missing price badge as a group and preserves unrelated layers", () => {
    const badge = canvasDocumentSchema.parse({
      ...document,
      layers: [{
        id: "price-badge", type: "group", x: 0.12, y: 0.1, width: 0.4, height: 0.1,
        children: [
          { id: "badge-background", type: "shape", shape: "rectangle", x: 0, y: 0,
            width: 0.4, height: 0.1, color: "#891522" },
          { ...document.layers[2], x: 0, y: 0 },
        ],
      }, document.layers[3]],
    });
    const template = createTemplate(badge, { "1080x1350": [bindings["1080x1350"][2]] });
    expect(template.formats[0].bindings[0]).toMatchObject({ hideGroupId: "price-badge" });
    const missing = fillTemplate(template, key, {});
    expect(missing.layers[0]).toMatchObject({ id: "price-badge", hidden: true });
    expect([...renderedLayerBounds(missing).keys()]).toEqual(["logo"]);
    expect(missing.layers[1]).toEqual(badge.layers[1]);
    const zero = fillTemplate(template, key, { price: "0" });
    expect([...renderedLayerBounds(zero).keys()]).toContain("badge-background");
  });

  it("moves text and elements off jewelry and inside each format's safe area", () => {
    const template = createTemplate(document, {});
    const box = { x: 0.3, y: 0.3, width: 0.4, height: 0.4 };
    const output = fillTemplate(template, key, {}, { size: document.size, box });
    expect(output.layers.map(({ id }) => id)).toEqual(document.layers.map(({ id }) => id));
    expect(output.layers[1]).toEqual(document.layers[1]);
    for (const snapshot of availableFormats(output)) {
      const { width, height } = snapshot.size;
      const safe = safeArea(snapshot.size);
      const margin = Math.min(width, height) * 0.03;
      const layout = renderedLayerBounds(snapshot);
      expect(layout.size).toBe(document.layers.length);
      for (const [id, layer] of layout) {
        if (id === "ar" || id === "logo") {
          expect(layer.x).toBeGreaterThanOrEqual(safe.x - 0.001);
          expect(layer.y).toBeGreaterThanOrEqual(safe.y - 0.001);
          expect(layer.x + layer.width).toBeLessThanOrEqual(safe.x + safe.width + 0.001);
          expect(layer.y + layer.height).toBeLessThanOrEqual(safe.y + safe.height + 0.001);
        }
        expect(
          layer.x + layer.width <= box.x * width - margin + 0.001 ||
            layer.x >= (box.x + box.width) * width + margin - 0.001 ||
            layer.y + layer.height <= box.y * height - margin + 0.001 ||
            layer.y >= (box.y + box.height) * height + margin - 0.001,
        ).toBe(true);
      }
    }
    const full = fillTemplate(
      template,
      key,
      {},
      { size: document.size, box: { x: 0, y: 0, width: 1, height: 1 } },
    );
    expect(full.layers.every(({ hidden }) => hidden)).toBe(true);
  });

  it("moves intersecting headings into distinct spaces and leaves a full-width footer in place", () => {
    const heading = document.layers[0];
    const stacked = canvasDocumentSchema.parse({
      ...document,
      layers: [
        { ...heading, rotation: 0, x: 0.14, y: 0.39, width: 0.72 },
        { ...heading, id: "second", rotation: 0, x: 0.14, y: 0.41, width: 0.72 },
        { id: "footer", type: "shape", shape: "rectangle", x: 0, y: 0.82, width: 1,
          height: 0.18, color: "#891522" },
      ],
    });
    const image = { size: stacked.size, box: { x: 0.1, y: 0.35, width: 0.8, height: 0.35 } };
    const output = fillTemplate(createTemplate(stacked, {}), key, {}, image);
    expect(output.layers[2]).toEqual(stacked.layers[2]);
    const bounds = renderedLayerBounds(output);
    const first = bounds.get("ar")!;
    const second = bounds.get("second")!;
    expect(first.y + first.height <= second.y + 0.001 ||
      second.y + second.height <= first.y + 0.001).toBe(true);
  });

  it("moves curved, outlined text whose rendered shadow reaches beyond its layout box", async () => {
    const styled = canvasDocumentSchema.parse({
      ...document,
      layers: [{
        ...document.layers[0], text: "Gold ring", rotation: 0, x: 0.3, y: 0.2,
        height: 0.06, fontSize: 0.065, curve: { radius: 0.11, angle: 140 },
        outline: { color: "#ffffff", width: 0.006 },
        shadow: { color: "#000000", opacity: 0.7, blur: 0.009, x: 0, y: 0.055 },
      }],
    });
    await registerDocumentFonts(styled, async () => { throw new Error("Unexpected custom font"); });
    const image = { size: styled.size, box: { x: 0.15, y: 0.33, width: 0.7, height: 0.32 } };
    const edge = image.box.y * styled.size.height - styled.size.width * 0.03;
    const layout = layerLayout(styled.layers, styled.size).get("ar")!.box;
    const painted = renderedLayerBounds(styled).get("ar")!;
    expect(layout.y + layout.height).toBeLessThan(edge);
    expect(painted.y + painted.height).toBeGreaterThan(edge);
    const output = fillTemplate(createTemplate(styled, {}), key, {}, image);
    const moved = renderedLayerBounds(output).get("ar")!;
    expect(moved.y + moved.height).toBeLessThanOrEqual(edge + 0.001);
  });

  it("flattens the saved portrait snapshot at full resolution as PNG and JPEG", async () => {
    const { flattenCanvas } = await import("./node.ts");
    const { sampleSourcePng, templateSample } = await import("./samples.ts");
    const square = resizeCanvas(
      templateSample,
      { width: 1080, height: 1080 },
      "color",
      document.background,
    );
    const resolveImage = async () => Buffer.from(sampleSourcePng, "base64");
    for (const encoding of ["png", "jpeg"] as const) {
      const bytes = await flattenCanvas(square, "1080x1350", encoding, resolveImage);
      expect(await sharp(bytes!).metadata()).toMatchObject({
        width: 1080,
        height: 1350,
        format: encoding,
      });
    }
    await expect(flattenCanvas(square, "1x1", "png", resolveImage)).resolves.toBeUndefined();
  });
});
