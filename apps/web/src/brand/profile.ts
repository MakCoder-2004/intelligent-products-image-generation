export const paletteSlots = ["primary", "secondary", "neutral", "accent"] as const;
export type PaletteSlot = (typeof paletteSlots)[number];
export const hexColor = /^#[\da-f]{6}$/i;

export function splitLines(value: string) {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}
