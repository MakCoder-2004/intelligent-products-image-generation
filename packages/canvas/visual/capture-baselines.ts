import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { canvasSamples } from "../src/samples.ts";

const url = new URL("/dev/canvas", process.env.BASELINE_URL ?? "http://127.0.0.1:3100");
const baselines = new URL("./baselines/", import.meta.url);
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ acceptDownloads: true });
  const response = await page.goto(url.href);
  if (!response?.ok()) {
    throw new Error(`Could not open ${url.href} (HTTP ${response?.status() ?? "unknown"}).`);
  }

  await mkdir(baselines, { recursive: true });
  for (const id of Object.keys(canvasSamples)) {
    const fileName = `${id}.png`;
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId(`download-${fileName}`).click(),
    ]);
    await download.saveAs(fileURLToPath(new URL(fileName, baselines)));
    console.log(`Captured ${fileName}`);
  }
} finally {
  await browser.close();
}
