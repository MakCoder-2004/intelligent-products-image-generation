import { expect, it } from "vitest";
import { visualSegments } from "./text-segments.ts";

it("keeps Arabic joining and diacritics intact while spacing Latin graphemes", () => {
  expect(visualSegments("خَاتم ذهبي ÁB 24K", "rtl", 2).map(({ text }) => text)).toEqual([
    "Á",
    "B",
    " ",
    "2",
    "4",
    "K",
    " ",
    "ذهبي",
    " ",
    "خَاتم",
  ]);
});

it.each([0, 2])("orders mixed text from full-line bidi levels with spacing %s", (spacing) => {
  const parts = visualSegments("خاتم (Studio 24K) ذهب", "rtl", spacing);
  expect(parts.map(({ text }) => text).join("")).toBe("ذهب (Studio 24K) خاتم");
  expect(
    parts
      .filter(({ direction }) => direction === "rtl")
      .map(({ text }) => text.trim())
      .filter(Boolean),
  ).toEqual(["ذهب", "خاتم"]);
});

it("mirrors paired punctuation resolved at an odd embedding level", () => {
  const parts = visualSegments("خاتم [ذهب]", "rtl", 0);
  expect(parts.map(({ text }) => text).join("")).toBe("[ذهب] خاتم");
});
