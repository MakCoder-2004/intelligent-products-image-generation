import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import sharp from "sharp";
import { z } from "zod";
import {
  generateInputSchema,
  generatedImageSchema,
  InvalidOutput,
  QuotaExceeded,
  RateLimited,
  Transient,
  visionInputSchema,
  type ProviderAdapter,
  type ProviderCallContext,
  type ProviderSettings,
} from "./types.ts";

export const fakeScenarioSchema = z
  .string()
  .transform((input) => {
    const separator = input.indexOf(":");
    if (separator === -1) return { kind: input };
    return {
      kind: input.slice(0, separator),
      value: Number(input.slice(separator + 1).trim() || Number.NaN),
    };
  })
  .pipe(
    z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.enum(["ok", "rate_limited", "invalid_json"]) }),
      z.strictObject({ kind: z.literal("quota_after"), value: z.int().nonnegative() }),
      z.strictObject({ kind: z.literal("slow"), value: z.number().min(0).max(2_147_483.647) }),
      z.strictObject({ kind: z.literal("qc_fail_rate"), value: z.number().min(0).max(1) }),
    ]),
  );

export type FakeVisionFixture = (input: { prompt: string; qcPassed: boolean }) => unknown;
const admittedQuotaCalls = { openai: new Set<string>(), codex: new Set<string>() };

export function createFakeProvider(
  settings: ProviderSettings,
  scenarioInput = "ok",
  visionFixture: FakeVisionFixture = ({ qcPassed }) => ({ ok: qcPassed }),
): ProviderAdapter {
  const scenario = fakeScenarioSchema.parse(scenarioInput);
  let quotaCalls = 0;
  const admitted = admittedQuotaCalls[settings.id];

  async function beforeCall({ idempotencyKey, attempt, signal }: ProviderCallContext) {
    signal?.throwIfAborted();
    await setTimeout(scenario.kind === "slow" ? scenario.value * 1000 : 25, undefined, {
      signal,
    });
    if (scenario.kind === "quota_after" && !admitted.has(idempotencyKey)) {
      if (quotaCalls >= scenario.value) {
        throw new QuotaExceeded("Fake provider quota exhausted");
      }
      quotaCalls += 1;
      admitted.add(idempotencyKey);
    }
    if (scenario.kind === "rate_limited" && attempt <= 2) {
      throw new RateLimited("Fake provider rate limited");
    }
    return idempotencyKey;
  }

  return {
    id: settings.id,
    async generate(input, context) {
      generateInputSchema.parse(input);
      const started = performance.now();
      const key = await beforeCall(context);
      const [r, g, b] = createHash("sha256").update(key).digest();
      let bytes: Buffer;
      try {
        bytes = await sharp({
          create: { width: 320, height: 400, channels: 3, background: { r, g, b } },
        })
          .png()
          .toBuffer();
      } catch (cause) {
        throw new Transient("Could not render the fake PNG", { cause });
      }
      context.signal?.throwIfAborted();
      return generatedImageSchema.parse({
        image: { bytes, contentType: "image/png" },
        model: settings.imageModel,
        estimatedCostUsd: Number(settings.estimatedImageCostUsd),
        durationMs: Math.round(performance.now() - started),
      });
    },
    async analyze(input, context) {
      const { prompt } = visionInputSchema.parse(input);
      const key = await beforeCall(context);
      if (scenario.kind === "invalid_json") {
        throw new InvalidOutput("Fake vision provider returned malformed JSON");
      }
      const sample = createHash("sha256").update(key).digest().readUInt32BE() / 2 ** 32;
      const qcPassed = scenario.kind !== "qc_fail_rate" || sample >= scenario.value;
      const parsed = await input.schema.safeParseAsync(visionFixture({ prompt, qcPassed }));
      if (!parsed.success) {
        throw new InvalidOutput("Fake vision output did not match its schema", {
          cause: parsed.error,
        });
      }
      return parsed.data;
    },
  };
}
