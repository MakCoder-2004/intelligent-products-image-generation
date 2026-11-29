import { writeFileSync } from "node:fs";
import tokens from "../../../docs/design/tokens.json" with { type: "json" };

const { color, font, type, radius, space, size, shadow, motion } = tokens;

const bundledFonts: Readonly<Record<string, string>> = {
  Geist: "--next-font-geist",
  "'IBM Plex Sans Arabic'": "--next-font-plex-arabic",
  "'Geist Mono'": "--next-font-geist-mono",
};

function properties(prefix: string, entries: [string, string | number][], unit = "") {
  return entries.map(([key, value]) => `  --${prefix}-${key}: ${value}${unit};`);
}

function fontStack(stack: string) {
  return stack
    .split(", ")
    .map((family) => {
      const variable = bundledFonts[family];
      return variable ? `var(${variable}, ${family})` : family;
    })
    .join(", ");
}

const variables = [
  ...properties("color", Object.entries(color)),
  ...properties(
    "font",
    Object.entries(font).map(([key, stack]) => [key, fontStack(stack)]),
  ),
  ...Object.entries(type).flatMap(([step, metrics]) =>
    Object.entries(metrics).map(([key, value]) => {
      const unit = key === "size" || key === "line" ? "px" : "";
      const cssValue = key === "font" ? `var(--font-${value})` : value;
      return `  --type-${step}-${key}: ${cssValue}${unit};`;
    }),
  ),
  ...properties("radius", Object.entries(radius), "px"),
  ...properties("space", space.map((value) => [String(value), value]), "px"),
  ...properties("size", Object.entries(size), "px"),
  ...properties("shadow", Object.entries(shadow)),
  ...properties("motion", Object.entries(motion)),
];

writeFileSync(
  new URL("../src/styles/tokens.css", import.meta.url),
  `/* Generated from docs/design/tokens.json by pnpm tokens. */\n:root {\n${variables.join("\n")}\n}\n`,
);
