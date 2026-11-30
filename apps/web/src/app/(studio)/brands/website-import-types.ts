import { z } from "zod";
import type { PaletteSlot } from "../../../brand/profile";

export const websiteLogoSchema = z.base64().max(256 * 1024);

export type WebsiteDraft = {
  source: string;
  name: string;
  description?: string;
  palette: Partial<Record<PaletteSlot, string>>;
  fonts: string[];
  mood: (
    "minimal" | "refined" | "modern" | "handcrafted" | "natural" | "bold" | "playful" | "classic"
  )[];
  logo?: string;
};

export type WebsiteImportState =
  | { status: "idle" | "invalid" | "unavailable" | "empty" }
  | { status: "ready"; draft: WebsiteDraft };
