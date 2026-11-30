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
  expect(long.every((name) => name.length <= 255)).toBe(true);
});

it("accepts saved canvas dimensions and rejects unusable export options", () => {
  expect(exportOptionsSchema.parse({ content: "original" })).toEqual({ content: "original" });
  expect(exportOptionsSchema.parse({ content: "both", formats: [custom] })).toEqual({ content: "both", formats: [custom] });
  expect(exportOptionsSchema.safeParse({ content: "edited", formats: [] }).success).toBe(false);
  expect(exportOptionsSchema.safeParse({ content: "edited", formats: [{ width: 4097, height: 1 }] }).success).toBe(false);
});
