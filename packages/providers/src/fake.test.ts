import {
  composeReferenceRecipePrompt,
  productAnalysisPromptForFake,
  productAnalysisSchema,
  referenceRecipeSchema,
} from "@ipig/core";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { z } from "zod";
import { providerContract } from "./contract.ts";
import { createFakeProvider } from "./fake.ts";
import { locateProduct } from "./locate-product.ts";
import { InvalidOutput, QuotaExceeded, RateLimited, type ProviderImage } from "./types.ts";

const inputImage: ProviderImage = {
  bytes: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC",
    "base64",
  ),
  contentType: "image/png",
};
const generationPrompt =
  "Generate a placeholder, preserving all product features. No text or logos.";
const visionPrompt = "Inspect the image";
const visionSchema = z.object({ ok: z.boolean() });
const visionInput = { images: [inputImage], prompt: visionPrompt, schema: visionSchema };
const settings = {
  id: "openai",
  enabled: true,
  concurrencyLimit: 1,
  imageModel: "fake-image",
  visionModel: "fake-vision",
  estimatedImageCostUsd: "0.10",
  estimatedVisionCostUsd: "0.02",
} as const;

for (const provider of ["openai", "codex"] as const) {
  providerContract(`Fake ${provider}`, {
    provider,
    create: () => createFakeProvider({ ...settings, id: provider }),
    inputImage,
    generationPrompt,
    visionPrompt,
    visionSchema,
    expectedVision: { ok: true },
  });
}

describe("fake provider scenarios", () => {
  it("validates the deterministic product location and fixture override", async () => {
    const context = { idempotencyKey: "locate-product:1", attempt: 1 };
    const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
    await expect(locateProduct(createFakeProvider(settings), inputImage, context)).resolves.toEqual({
      x: 0.3, y: 0.3, width: 0.4, height: 0.4,
    });
    await expect(locateProduct(createFakeProvider(settings, "ok", undefined, box), inputImage, context)).resolves.toEqual(box);
    const outside = createFakeProvider(settings, "ok", undefined, { ...box, width: 0.95 });
    await expect(locateProduct(outside, inputImage, context)).rejects.toBeInstanceOf(InvalidOutput);
  });
  it("tints the transparent mask region and preserves pixels outside it", async () => {
    const size = { width: 2, height: 1 };
    const original = Buffer.from([140, 110, 90, 140, 110, 90]);
    const source = await sharp(original, { raw: { ...size, channels: 3 } }).png().toBuffer();
    const mask = await sharp(Buffer.from([0, 0, 0, 0, 0, 0, 0, 255]), {
      raw: { ...size, channels: 4 },
    }).png().toBuffer();
    const result = await createFakeProvider(settings).generate({
      inputImages: [{ bytes: source, contentType: "image/png" }],
      prompt: "Relight the selected area",
      size,
      edit: { operation: "relight", mask: { bytes: mask, contentType: "image/png" } },
    }, { idempotencyKey: "canvas-mask:1", attempt: 1 });
    const pixels = await sharp(result.image.bytes).removeAlpha().raw().toBuffer();
    expect(pixels.subarray(0, 3)).not.toEqual(original.subarray(0, 3));
    expect(pixels.subarray(3)).toEqual(original.subarray(3));
  });

  it("returns a valid analysis for a clear unsupported product", async () => {
    await expect(
      createFakeProvider(settings).analyze(
        {
          images: [inputImage],
          prompt: productAnalysisPromptForFake("sample-unsupported.png"),
          schema: productAnalysisSchema,
        },
        { idempotencyKey: "unsupported-product:1", attempt: 1 },
      ),
    ).resolves.toMatchObject({
      target: { ambiguous: false },
      category: { suggested: "unsupported", confidence: 0.97 },
      attributes: { metalColor: "Silver-toned", stones: null },
    });
  });

  it("returns the recipe fixture for extraction prompts and honors invalid_json", async () => {
    const input = { images: [inputImage], prompt: composeReferenceRecipePrompt([]), schema: referenceRecipeSchema };
    const context = { idempotencyKey: "reference-job:1", attempt: 1 };
    expect((await createFakeProvider(settings).analyze(input, context)).recolorSlots.map(({ status }) => status))
      .toEqual(["observed", "absent", "uncertain"]);
    await expect(createFakeProvider(settings, "invalid_json").analyze(input, context))
      .rejects.toBeInstanceOf(InvalidOutput);
  });

  it.each(["quota_after:1.5", "slow:-1", "qc_fail_rate:1.1"])(
    "rejects an out-of-range scenario parameter (%s)",
    (scenario) => {
      expect(() => createFakeProvider(settings, scenario)).toThrow(z.ZodError);
    },
  );
  it("counts image and vision calls toward the same quota", async () => {
    const adapter = createFakeProvider(settings, "quota_after:1");
    const jobInput = { inputImages: [inputImage], prompt: generationPrompt, size: "4:5" as const };
    const context = { idempotencyKey: "same-job:1", attempt: 1 };
    const first = await adapter.generate(jobInput, context);
    expect((await adapter.generate(jobInput, context)).image.bytes).toEqual(first.image.bytes);
    const restarted = createFakeProvider(settings, "quota_after:0");
    expect((await restarted.generate(jobInput, context)).image.bytes).toEqual(first.image.bytes);
    await expect(
      adapter.analyze(visionInput, { idempotencyKey: "other-job:1", attempt: 1 }),
    ).rejects.toBeInstanceOf(QuotaExceeded);
  });

  it("rate-limits the first two attempts and allows a later attempt after a restart", async () => {
    const adapter = createFakeProvider(settings, "rate_limited");
    const context = { idempotencyKey: "job:1", attempt: 1 };
    await expect(adapter.analyze(visionInput, context)).rejects.toBeInstanceOf(RateLimited);
    await expect(
      adapter.analyze(visionInput, { idempotencyKey: "job:2", attempt: 2 }),
    ).rejects.toBeInstanceOf(RateLimited);
    const restarted = createFakeProvider(settings, "rate_limited");
    await expect(
      restarted.analyze(visionInput, { idempotencyKey: "job:3", attempt: 3 }),
    ).resolves.toEqual({
      ok: true,
    });
  });

  it("reports malformed JSON with its typed error", async () => {
    await expect(
      createFakeProvider(settings, "invalid_json").analyze(visionInput, {
        idempotencyKey: "invalid-json:1",
        attempt: 1,
      }),
    ).rejects.toBeInstanceOf(InvalidOutput);
  });

  it("delays slow calls and responds to cancellation", async () => {
    const adapter = createFakeProvider(settings, "slow:0.1");
    const { durationMs } = await adapter.generate(
      {
        inputImages: [inputImage],
        prompt: generationPrompt,
        size: "4:5",
      },
      { idempotencyKey: "slow-image:1", attempt: 1 },
    );
    expect(durationMs).toBeGreaterThanOrEqual(90);
    const controller = new AbortController();
    const pending = adapter.analyze(visionInput, {
      idempotencyKey: "slow",
      attempt: 1,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("makes QC failure deterministic for a job and honors probability endpoints", async () => {
    const context = { idempotencyKey: "qc-job:1", attempt: 1 };
    const first = await createFakeProvider(settings, "qc_fail_rate:0.5").analyze(
      visionInput,
      context,
    );
    expect(
      await createFakeProvider(settings, "qc_fail_rate:0.5").analyze(visionInput, context),
    ).toEqual(first);
    await expect(
      createFakeProvider(settings, "qc_fail_rate:0").analyze(visionInput, context),
    ).resolves.toEqual({ ok: true });
    await expect(
      createFakeProvider(settings, "qc_fail_rate:1").analyze(visionInput, context),
    ).resolves.toEqual({ ok: false });
  });
});
