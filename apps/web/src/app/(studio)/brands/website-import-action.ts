"use server";

import { publicWebsiteUrl, websiteInputSchema } from "./public-website";
import { inspectWebsite } from "./website-import";
import type { WebsiteImportState } from "./website-import-types";

export async function importBrandWebsite(
  _state: WebsiteImportState,
  form: FormData,
): Promise<WebsiteImportState> {
  const input = websiteInputSchema.safeParse(form.get("website"));
  if (!input.success) return { status: "invalid" };
  let url: URL;
  try {
    url = publicWebsiteUrl(input.data);
  } catch {
    return { status: "invalid" };
  }
  try {
    const draft = await inspectWebsite(url);
    return draft ? { status: "ready", draft } : { status: "empty" };
  } catch {
    return { status: "unavailable" };
  }
}
