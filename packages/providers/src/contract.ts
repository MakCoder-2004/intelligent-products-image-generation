import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  generatedImageSchema,
  InvalidOutput,
  type ProviderAdapter,
  type ProviderImage,
} from "./types.ts";
import type { ProviderId } from "@ipig/core";
import { randomUUID } from "node:crypto";

function callContext() {
  return { idempotencyKey: `${randomUUID()}:1`, attempt: 1 };
}

export function providerContract<T>(
  name: string,
  fixture: {
    provider: ProviderId;
    create: () => ProviderAdapter;
    inputImage: ProviderImage;
    referenceImage?: ProviderImage;
    imageMetadata?: Pick<z.output<typeof generatedImageSchema>, "model" | "estimatedCostUsd" | "metadata">;
    generationPrompt: string;
    visionPrompt: string;
    visionSchema: z.ZodType<T>;
    expectedVision: T;
  },
) {
  const images = fixture.referenceImage
    ? [fixture.inputImage, fixture.referenceImage]
    : [fixture.inputImage];
  describe(`${name} provider contract`, () => {
    it("returns a decodable 4:5 image with model, cost and duration", async () => {
      const adapter = fixture.create();
      expect(adapter.id).toBe(fixture.provider);
      const result = generatedImageSchema.parse(
        await adapter.generate(
          {
            inputImages: images,
            prompt: fixture.generationPrompt,
            size: "4:5",
          },
          callContext(),
        ),
      );
      const { data, info } = await sharp(result.image.bytes)
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(data.byteLength).toBeGreaterThan(0);
      expect(info.width * 5).toBe(info.height * 4);
      if (fixture.imageMetadata) expect(result).toMatchObject(fixture.imageMetadata);
    });

    it("returns vision JSON parsed by the supplied schema", async () => {
      const output = await fixture.create().analyze(
        {
          images,
          prompt: fixture.visionPrompt,
          schema: fixture.visionSchema,
        },
        callContext(),
      );
      expect(output).toEqual(fixture.expectedVision);
    });

    it("classifies vision output that fails the supplied schema", async () => {
      await expect(
        fixture.create().analyze(
          {
            images,
            prompt: fixture.visionPrompt,
            schema: z.never(),
          },
          callContext(),
        ),
      ).rejects.toBeInstanceOf(InvalidOutput);
    });
  });
}
