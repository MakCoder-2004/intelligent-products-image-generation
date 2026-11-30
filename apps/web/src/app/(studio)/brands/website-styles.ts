import postcss, { type Declaration, type Root } from "postcss";
import { paletteSlots, type PaletteSlot } from "../../../brand/profile";
import { cleanText } from "./website-markup";

function websiteColor(raw: string) {
  const value = raw.trim();
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value)?.[1];
  if (hex)
    return (
      "#" + (hex.length === 3 ? Array.from(hex, (part) => part + part).join("") : hex).toUpperCase()
    );
  if (/^white$/i.test(value)) return "#FFFFFF";
  if (/^black$/i.test(value)) return "#000000";
  const notation = /^(rgba?|hsl)\((.*)\)$/i.exec(value);
  const parts = (notation?.[2] ?? value).trim().split(/[,\s]+/);
  if (parts.length !== 3 || parts.some((part) => !/^-?\d+(?:\.\d+)?%?$/.test(part))) return;
  let channels = parts.map((part) => Number.parseFloat(part));
  if (notation?.[1].toLowerCase() === "hsl") {
    if (!parts[1].endsWith("%") || !parts[2].endsWith("%") || /%$/.test(parts[0])) return;
    const [hue, saturation, lightness] = channels;
    if ([saturation, lightness].some((number) => number < 0 || number > 100)) return;
    const light = lightness / 100;
    const chroma = (saturation / 100) * Math.min(light, 1 - light);
    channels = [0, 8, 4].map((offset) => {
      const position = (offset + (((hue % 360) + 360) % 360) / 30) % 12;
      return 255 * (light - chroma * Math.max(-1, Math.min(position - 3, 9 - position, 1)));
    });
  } else {
    channels = channels.map((number, index) =>
      parts[index].endsWith("%") ? (number * 255) / 100 : number,
    );
  }
  if (channels.some((number) => number < 0 || number > 255)) return;
  return (
    "#" +
    channels
      .map((number) => Math.round(number).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function slotForProperty(prop: string): PaletteSlot | undefined {
  if (
    !prop.startsWith("--") ||
    /(?:text|foreground|border|opacity|hover|shadow|outline)/.test(prop)
  )
    return;
  if (/(?:accent|highlight|link)/.test(prop)) return "accent";
  if (/secondary/.test(prop)) return "secondary";
  if (/(?:neutral|background|surface|canvas)/.test(prop)) return "neutral";
  if (/(?:primary|button|brand|base-accent)/.test(prop)) return "primary";
}

const genericFonts = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "sans-serif",
  "serif",
  "monospace",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "cursive",
  "fantasy",
  "-apple-system",
  "blinkmacsystemfont",
  "arial",
  "helvetica",
  "segoe ui",
  "times new roman",
]);

function readFamily(value: string) {
  const name = cleanText(value.split(",")[0].replace(/^["']|["']$/g, ""), 80);
  return name &&
    !genericFonts.has(name.toLowerCase()) &&
    !/font[ -]?awesome|icons?|icomoon|dashicons|dingbats/i.test(name) &&
    /^[\p{L}\p{N} _-]+$/u.test(name)
    ? name
    : undefined;
}

export function readWebsiteStyles(sources: string[], theme?: string) {
  const variableValues = new Map<string, string>();
  const colors = new Map<string, number>();
  const slots: Partial<Record<PaletteSlot, { value: string; rank: number }>> = {};
  const fonts = new Map<string, number>();
  const roots: Root[] = [];
  for (const css of sources) {
    try {
      roots.push(postcss.parse(css));
    } catch {
      /* One invalid sheet can be skipped. */
    }
  }
  function record(slot: PaletteSlot, value: string, rank: number) {
    if (!slots[slot] || slots[slot].rank <= rank) slots[slot] = { value, rank };
  }
  for (const root of roots) {
    root.walkDecls(/^--/, (decl) => {
      if (decl.parent?.type !== "rule" || decl.value.length > 512) return;
      const selector = decl.parent.selector;
      const isDefault = /(^|,\s*)(?::root|html|body|\.color-scheme-1)(?:\s*,|\s*$)/.test(selector);
      if (!variableValues.has(decl.prop) || isDefault) {
        if (decl.parent.parent?.type === "root") variableValues.set(decl.prop, decl.value);
      }
    });
  }
  function resolveValue(value: string) {
    let remaining = 16;
    function expand(text: string, depth: number): string {
      if (depth >= 5 || remaining <= 0) return text;
      return text.replace(
        /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\s*\)/g,
        (whole, name: string, fallback?: string) => {
          const variable = variableValues.get(name);
          return variable && remaining-- > 0 ? expand(variable, depth + 1) : (fallback ?? whole);
        },
      );
    }
    return expand(value, 0);
  }
  function observe(decl: Declaration) {
    const prop = decl.prop.toLowerCase();
    const selector = decl.parent?.type === "rule" ? decl.parent.selector.toLowerCase() : "";
    if (decl.value.length > 512) return;
    const value = resolveValue(decl.value);
    if (
      prop === "font-family" ||
      /^--.*(?:font.*family|font-family|font-heading|font-body)/.test(prop)
    ) {
      const family = readFamily(value);
      if (family) {
        const rank =
          decl.parent?.type === "atrule"
            ? 1
            : /\b(h[1-3]|html|body)\b|heading|font-body|font-mono/.test(selector + " " + prop)
              ? 5
              : 2;
        fonts.set(family, Math.max(fonts.get(family) ?? 0, rank));
      }
    }
    if (!/color|background|surface|accent|primary|secondary|neutral/.test(prop)) return;
    const color = websiteColor(value);
    if (!color) return;
    const semantic = slotForProperty(prop);
    if (semantic) record(semantic, color, decl.value === variableValues.get(decl.prop) ? 6 : 3);
    if (!prop.startsWith("--") && /^(background|background-color)$/.test(prop)) {
      if (/^(html|body|:root)(\s*,|$)/.test(selector)) record("neutral", color, 5);
      if (/button|\.btn|\bcta\b/.test(selector) && !/hover|disabled/.test(selector))
        record("primary", color, 4);
    }
    colors.set(color, (colors.get(color) ?? 0) + (prop === "color" ? 1 : 2));
  }
  for (const root of roots) root.walkDecls(observe);
  const themeColor = theme && websiteColor(theme);
  if (themeColor) record("primary", themeColor, 2);
  const palette: Partial<Record<PaletteSlot, string>> = {};
  for (const slot of paletteSlots) if (slots[slot]) palette[slot] = slots[slot].value;
  const available = [...colors]
    .filter(
      ([color]) =>
        !Object.values(palette).includes(color) && color !== "#000000" && color !== "#FFFFFF",
    )
    .sort((a, b) => b[1] - a[1]);
  for (const slot of ["primary", "secondary", "accent"] as const) {
    if (!palette[slot]) {
      const next = available.shift();
      if (next) palette[slot] = next[0];
    }
  }
  return {
    palette,
    fonts: [...fonts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([family]) => family),
  };
}
