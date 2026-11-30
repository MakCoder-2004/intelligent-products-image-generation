import { expect, it } from "vitest";
import { exportFiles } from "./export-files.ts";

const variant = { sku: "RING-02", position: 3, originalKey: "brand/outputs/generated.jpg" };
const portrait = { width: 1080, height: 1350 };
const square = { width: 1080, height: 1080 };
const story = { width: 1080, height: 1920 };
const custom = { width: 777, height: 1222 };
const design = {
  id: "design",
  revision: "latest",
  editedFormats: [portrait, square, story, custom],
};
const original = { kind: "original", name: "RING-02_3_4x5.jpg", key: variant.originalKey };

it("names original and edited files only once per requested saved format", () => {
  expect(exportFiles(variant, design, { content: "original", formats: [story] })).toEqual([
    original,
  ]);
  expect(exportFiles(variant, design, {})).toEqual([
    {
      kind: "edited",
      name: "RING-02_3_4x5_edited.jpg",
      designId: design.id,
      revision: design.revision,
      format: "1080x1350",
    },
    {
      kind: "edited",
      name: "RING-02_3_1x1_edited.jpg",
      designId: design.id,
      revision: design.revision,
      format: "1080x1080",
    },
    {
      kind: "edited",
      name: "RING-02_3_9x16_edited.jpg",
      designId: design.id,
      revision: design.revision,
      format: "1080x1920",
    },
    {
      kind: "edited",
      name: "RING-02_3_777x1222_edited.jpg",
      designId: design.id,
      revision: design.revision,
      format: "777x1222",
    },
  ]);
  expect(
    exportFiles(variant, design, {
      content: "both",
      formats: [square, square, { width: 1, height: 1 }],
    }),
  ).toEqual([
    original,
    {
      kind: "edited",
      name: "RING-02_3_1x1_edited.jpg",
      designId: design.id,
      revision: design.revision,
      format: "1080x1080",
    },
  ]);
});

it("falls back to a single original when no edited format is available", () => {
  expect(exportFiles(variant, undefined, {})).toEqual([original]);
  expect(exportFiles(variant, { ...design, editedFormats: [] }, { content: "both" })).toEqual([
    original,
  ]);
  expect(exportFiles(variant, design, { formats: [{ width: 1, height: 1 }] })).toEqual([original]);
});

it("keeps distinct SKUs distinct after escaping and shortening", () => {
  const names = (sku: string) =>
    exportFiles({ ...variant, sku }, design, { content: "both" }).map(({ name }) => name);
  expect(names("RING/01")[0]).toBe("RING%2F01_3_4x5.jpg");
  expect(names("RING_01")[0]).toBe("RING_01_3_4x5.jpg");
  expect(names("RING%2F01")[0]).toBe("RING%252F01_3_4x5.jpg");
  const prefix = "خاتم".repeat(30);
  const long = [...names(`${prefix}01`), ...names(`${prefix}02`)];
  expect(new Set(long).size).toBe(long.length);
  expect(long.every((name) => name.length <= 255)).toBe(true);
});
