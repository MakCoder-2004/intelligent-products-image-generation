import type { useTranslations } from "next-intl";
import { hexColor } from "../../../brand/profile";
import type { WebsiteDraft, WebsiteMood } from "./website-import-types";

export function visualWebsiteMood(palette: WebsiteDraft["palette"]): WebsiteMood[] {
  const rgb = (hex: string) =>
    [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const colors = Object.values(palette).map(rgb);
  if (!colors.length) return [];

  const brightness = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const chroma = (channels: number[]) => Math.max(...channels) - Math.min(...channels);
  const strongest = [...colors].sort((a, b) => chroma(b) - chroma(a))[0];
  const background = palette.neutral
    ? rgb(palette.neutral)
    : colors.find((color) => chroma(color) < 25 && brightness(color) >= 220);
  const moods: WebsiteMood[] = [];

  if (colors.length > 1 && chroma(strongest) < 25) moods.push("monochrome");
  if (background && brightness(background) >= 220) moods.push("airy");
  if (background && brightness(background) <= 52) moods.push("dramatic");
  if (chroma(strongest) >= 36 && Math.abs(strongest[0] - strongest[2]) >= 20) {
    moods.push(strongest[0] > strongest[2] ? "warm" : "cool");
  }
  if (!moods.length) moods.push(chroma(strongest) >= 95 ? "vivid" : "muted");
  return moods;
}

type GuideTranslator = ReturnType<typeof useTranslations<"BrandKit.website">>;

export function buildWebsiteGuide(draft: WebsiteDraft, t: GuideTranslator) {
  const mood = draft.declared.mood.length
    ? draft.declared.mood
    : draft.mood.map((word) => t(`moods.${word}`));
  const doRules = draft.mood.map((word) => t(`styleRules.${word}.do`));
  const dontRules = draft.mood.map((word) => t(`styleRules.${word}.dont`));
  const { neutral, accent, primary } = draft.palette;
  if (neutral && hexColor.test(neutral)) doRules.push(t("rules.background", { color: neutral }));
  if (accent && hexColor.test(accent)) doRules.push(t("rules.accent", { color: accent }));
  if (!neutral && primary && hexColor.test(primary))
    doRules.push(t("rules.primary", { color: primary }));
  if (draft.fonts.length)
    doRules.push(t("rules.type", { fonts: draft.fonts.slice(0, 2).join(", ").slice(0, 160) }));
  if (draft.logo) doRules.push(t("rules.logo"));
  if (accent && hexColor.test(accent)) dontRules.push(t("rules.accentLimit", { color: accent }));
  return {
    mood,
    doRules: draft.declared.doRules.length ? draft.declared.doRules : doRules,
    dontRules: draft.declared.dontRules.length ? draft.declared.dontRules : dontRules,
  };
}
