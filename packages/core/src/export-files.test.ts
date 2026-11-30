import { expect, it } from "vitest";
import { exportFiles } from "./export-files.ts";
import { exportOptionsSchema, type ExportOptions } from "./export.ts";

const portrait = { width: 1080, height: 1350 };
const variant = { sku: "RING-02", position: 3, output: { key: "brand/outputs/generated.jpg", ...portrait } };
const square = { width: 1080, height: 1080 };
const story = { width: 1080, height: 1920 };
const custom = { width: 777, height: 1222 };
const design = {
  id: "design",
  revision: "latest",
  editedFormats: [portrait, square, story, custom],
};
const original = { kind: "original", filename: "RING-02_3_4x5.jpg", format: "1080x1350", key: variant.output.key };
const files = (options: ExportOptions, edit: typeof design | null = design) =>
  exportFiles(variant, edit, options, new Set());

it("names original and edited files only once per requested saved format", () => {
  expect(files({ content: "original", formats: [story] })).toEqual([
    original,
  ]);
  expect(files({ content: "edited" })).toEqual([
    {
      kind: "edited",
      filename: "RING-02_3_4x5_edited.jpg",
      format: "1080x1350",
    },
    {
      kind: "edited",
      filename: "RING-02_3_1x1_edited.jpg",
      format: "1080x1080",
    },
    {
      kind: "edited",
      filename: "RING-02_3_9x16_edited.jpg",
      format: "1080x1920",
    },
    {
      kind: "edited",
      filename: "RING-02_3_777x1222_edited.jpg",
      format: "777x1222",
    },
  ]);
  expect(
    files({
      content: "both",
      formats: [square, square, { width: 1, height: 1 }],
    }),
  ).toEqual([
    original,
    {
      kind: "edited",
      filename: "RING-02_3_1x1_edited.jpg",
      format: "1080x1080",
    },
  ]);
});

it("falls back to a single original when no edited format is available", () => {
  expect(files({ content: "edited" }, null)).toEqual([original]);
  expect(files({ content: "both" }, { ...design, editedFormats: [] })).toEqual([
    original,
  ]);
  expect(files({ content: "edited", formats: [{ width: 1, height: 1 }] })).toEqual([original]);
});

it("keeps distinct SKUs distinct after escaping and shortening", () => {
  const used = new Set<string>();
  const names = (sku: string) =>
    exportFiles({ ...variant, sku }, design, { content: "both" }, used).map(({ filename }) => filename);
  expect(names("RING/01")[0]).toBe("RING%2F01_3_4x5.jpg");
  expect(names("RING_01")[0]).toBe("RING_01_3_4x5.jpg");
  expect(names("RING%2F01")[0]).toBe("RING%252F01_3_4x5.jpg");
  expect(names("ring/01").slice(0, 2)).toEqual(["ring%2F01-2_3_4x5.jpg", "ring%2F01-2_3_4x5_edited.jpg"]);
  expect(names("RING/01")[0]).toBe("RING%2F01-3_3_4x5.jpg");
  const prefix = "خاتم".repeat(30);
  const long = [...names(`${prefix}01`), ...names(`${prefix}02`)];
  expect(new Set(long).size).toBe(long.length);
  expect(long.every((name) => name.startsWith("خاتم") && new TextEncoder().encode(name).length <= 255)).toBe(true);
});

it("preserves Unicode letters, marks and digits in NFKC and disambiguates case", () => {
  const used = new Set<string>();
  const name = (sku: string) => exportFiles({ ...variant, sku }, null, { content: "original" }, used)[0].filename;
  expect(name("ﺧﺎﺗَﻢ ١٢-Ａ")).toBe("خاتَم ١٢-A_3_4x5.jpg");
  expect(name("خاتَم ١٢-a")).toBe("خاتَم ١٢-a-2_3_4x5.jpg");
  expect(name("É")).toBe("É_3_4x5.jpg");
  expect(name("e\u0301")).toBe("é-2_3_4x5.jpg");
});

it("escapes unsafe characters and trailing dots and spaces", () => {
  const name = (sku: string) => exportFiles({ ...variant, sku }, null, { content: "original" }, new Set())[0].filename;
  expect(name('A<>:"/\\|?*%\u0000\u007F\u202E')).toBe("A%3C%3E%3A%22%2F%5C%7C%3F%2A%25%00%7F%E2%80%AE_3_4x5.jpg");
  expect(name("RING .01. ")).toBe("RING .01%2E%20_3_4x5.jpg");
});

it("escapes Windows device names, including those before an extension", () => {
  const devices = ["CON", "PRN", "AUX", "NUL", ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
    ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)];
  const name = (sku: string) => exportFiles({ ...variant, sku }, null, { content: "original" }, new Set())[0].filename;
  for (const device of devices) expect(name(device)).toMatch(/^%[\dA-F]{2}/u);
  expect(name("con.jpg")).toBe("%63on.jpg_3_4x5.jpg");
  expect(name("LPT¹.name")).toBe("%4CPT1.name_3_4x5.jpg");
  expect(name("COM10.jpg")).toBe("COM10.jpg_3_4x5.jpg");
});

it("keeps exact small dimensions distinct from preset aspect ratio labels", () => {
  expect(files({ content: "edited" }, { ...design, editedFormats: [square, { width: 1, height: 1 }] })
    .map(({ filename }) => filename)).toEqual(["RING-02_3_1x1_edited.jpg", "RING-02_3_1x1px_edited.jpg"]);
});

it("accepts saved canvas dimensions and rejects unusable export options", () => {
  expect(exportOptionsSchema.parse({ content: "original" })).toEqual({ content: "original" });
  expect(exportOptionsSchema.parse({ content: "both", formats: [custom] })).toEqual({ content: "both", formats: [custom] });
  expect(exportOptionsSchema.safeParse({ content: "edited", formats: [] }).success).toBe(false);
  expect(exportOptionsSchema.safeParse({ content: "edited", formats: [{ width: 4097, height: 1 }] }).success).toBe(false);
});
