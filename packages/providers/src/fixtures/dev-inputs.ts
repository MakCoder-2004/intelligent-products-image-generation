import { readFile } from "node:fs/promises";
import type { ProviderImage } from "../types.ts";

export function readDevProviderInputs(): Promise<ProviderImage[]> {
  return Promise.all(
    ["product", "reference"].map(async (name) => ({
      bytes: await readFile(new URL(`./${name}.png`, import.meta.url)),
      contentType: "image/png",
    })),
  );
}
