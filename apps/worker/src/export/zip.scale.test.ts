import sharp from "sharp";
import { expect, test } from "vitest";
import { readStoredZip } from "./read-zip.test-fixture.ts";
import { createExportFixture } from "./zip.test-fixture.ts";

test("exports and downloads 501 approved images through signed storage", async () => {
  await using cleanup = new AsyncDisposableStack();
  const count = 501;
  const width = 384;
  const height = 480;
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 123;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) | 0;
    pixels[i] = seed >>> 24;
  }
  const bytes = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const { boss, fixtures, job, storage, dispatch, readJob } = await createExportFixture(cleanup, count, bytes);

  const started = performance.now();
  const memoryUsed = () => {
    const { heapUsed, external, arrayBuffers } = process.memoryUsage();
    // Node includes arrayBuffers in external memory.
    return heapUsed + Math.max(external, arrayBuffers);
  };
  // Collect first so the samples count memory the build retains (whole-archive buffering would), not pending garbage.
  const collect = globalThis.gc;
  if (!collect) throw new Error("run with --expose-gc (vitest.scale.config.ts)");
  collect();
  const baseline = memoryUsed();
  let peak = baseline;
  const sample = () => {
    collect();
    peak = Math.max(peak, memoryUsed());
  };
  const sampler = setInterval(sample, 50);
  try {
    await dispatch();
    sample();
  } finally {
    clearInterval(sampler);
  }
  const buildMemoryLimit = 64 * 1024 * 1024;
  expect(peak - baseline, "peak build memory growth in bytes").toBeLessThan(buildMemoryLimit);
  await boss.complete("export-zip", job.id);
  const ready = await readJob();
  expect(ready).toMatchObject({ status: "ready", done: count, total: count, itemCount: count, stagingKey: null });
  const finalKey = ready?.fileKey;
  expect(finalKey).toBeTruthy();

  const response = await fetch(await storage.signedUrl(finalKey!, 60, "approved.zip"));
  expect(response.ok).toBe(true);
  const zip = Buffer.from(await response.arrayBuffer());
  expect(zip.length).toBeGreaterThan(buildMemoryLimit);
  const entries = readStoredZip(zip);
  expect([...entries.keys()]).toEqual([
    ...fixtures.map(({ sku }) => `${sku}_1_4x5.jpg`),
    "metadata.csv",
  ]);
  expect(entries.get("metadata.csv")!.toString("utf8").split("\r\n")).toHaveLength(count + 2);
  expect(performance.now() - started).toBeLessThan(60_000);
}, 90_000);
