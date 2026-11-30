import { canvasSnapshot } from "@ipig/canvas/formats";
import { createBaseDocument } from "@ipig/canvas/schema";
import { schema } from "@ipig/db";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { expect, test } from "vitest";
import { readStoredZip } from "./read-zip.test-fixture.ts";
import { createExportFixture } from "./zip.test-fixture.ts";

test("exports and downloads 501 approved images, including canvas edits, with bounded build memory", async () => {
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
  const editedSize = { width: 8, height: 10 };
  const { db, boss, fixtures, job, storage, keys, output, dispatch, readJob } = await createExportFixture(
    cleanup, count, bytes, { content: "edited", formats: [editedSize] },
  );

  // Unrequested formats contain about 76 MiB of text across 20 designs. The worker renders a
  // small format for each design, so any batch-wide retention would break the 64 MiB bound.
  const editedCount = 20;
  const thumbnail = await sharp(bytes).resize(editedSize.width, editedSize.height).png().toBuffer();
  const text = "خ".repeat(1950);
  const layers = Array.from({ length: 100 }, (_, index) => ({
    type: "text", id: `text-${index}`,
    x: 0, y: 0, width: 1, height: 1, fontFamily: "sans-serif", fontSize: 0.1, color: "#000000",
  }));
  for (const { attemptId, variantId } of fixtures.slice(0, editedCount)) {
    const sourceKey = `${output.key}/${attemptId}.png`;
    keys.add(sourceKey);
    await storage.put(sourceKey, thumbnail, "image/png");
    await db.update(schema.attempts).set({ output: { ...output, key: sourceKey, ...editedSize } })
      .where(eq(schema.attempts.id, attemptId));
    const baseDocument = createBaseDocument(sourceKey);
    const [design] = await db.insert(schema.canvasDesigns).values({ baseDocument, sourceKey, attemptId, variantId })
      .returning({ id: schema.canvasDesigns.id });
    const snapshot = canvasSnapshot(baseDocument);
    await db.insert(schema.designVersions).values({
      designId: design.id, number: 1,
      document: {
        ...snapshot, version: baseDocument.version, size: editedSize,
        formats: Array.from({ length: 10 }, (_, index) => ({
          ...snapshot, size: { width: 1080, height: 1250 + index },
          layers: layers.map((layer) => ({ ...layer, text: `${text}${attemptId}-${index}-${layer.id}` })),
        })),
      },
    });
  }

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
    ...fixtures.map(({ sku }, index) => `${sku}_1_${index < editedCount ? "8x10_edited" : "4x5"}.jpg`),
    "metadata.csv",
  ]);
  expect(entries.get("metadata.csv")!.toString("utf8").split("\r\n")).toHaveLength(count + 2);
  expect(performance.now() - started).toBeLessThan(60_000);
}, 90_000);
