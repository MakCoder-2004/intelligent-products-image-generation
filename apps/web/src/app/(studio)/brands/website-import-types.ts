import { z } from "zod";
import type { PaletteSlot } from "../../../brand/profile";

export const websiteLogoSchema = z.base64().max(256 * 1024);

export type WebsiteMood =
  | "minimal"
  | "refined"
  | "modern"
  | "handcrafted"
  | "natural"
  | "bold"
  | "playful"
  | "classic"
  | "monochrome"
  | "airy"
  | "dramatic"
  | "warm"
  | "cool"
  | "vivid"
  | "muted";

export type DeclaredWebsiteGuide = { mood: string[]; doRules: string[]; dontRules: string[] };

export type WebsiteDraft = {
  source: string;
  name: string;
  description?: string;
  palette: Partial<Record<PaletteSlot, string>>;
  fonts: string[];
  mood: WebsiteMood[];
  declared: DeclaredWebsiteGuide;
  logo?: string;
};

export type WebsiteImportState =
  | { status: "idle" | "invalid" | "unavailable" | "empty" }
  | { status: "ready"; draft: WebsiteDraft };
