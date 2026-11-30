import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  generationPromptPrefix,
  productAnalysisPrompt,
  qcPromptPrefix,
  referenceRecipePromptPrefix,
  referenceRecipeSchema,
  type ProductAnalysis,
  type QcResult,
} from "@ipig/core";
import sharp from "sharp";
import { z } from "zod";
import { locateProductPrompt, type ProductBox } from "./locate-product.ts";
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

const fakeProductBox: ProductBox = { x: 0.3, y: 0.3, width: 0.4, height: 0.4 };

const referenceCategoriesSchema = z.array(z.object({ category: z.string() }));

function referenceRecipeFixture(prompt: string) {
  const rules = referenceCategoriesSchema.parse(JSON.parse(prompt.slice(prompt.lastIndexOf("\n") + 1)));
  const categories = new Set(rules.map(({ category }) => category));
  return { ...fakeReferenceRecipe, suitableCategories: fakeReferenceRecipe.suitableCategories.filter((slug) => categories.has(slug)) };
}

const fakeReferenceRecipe = {
  shotType: "Flat lay",
  pose: null,
  bodyPlacement: null,
  composition: "Diagonal placement with negative space",
  surface: "Matte paper",
  scene: "A continuous paper backdrop",
  props: [],
  lighting: "Diffuse daylight",
  lightingDirection: "From the upper edge",
  lightingQuality: "Soft",
  lightingTemperature: "Neutral",
  camera: { angle: "Top down", framing: "Tight crop", depthOfField: "Deep" },
  moodTags: ["quiet", "minimal"],
  recolorSlots: [
    { kind: "background", surface: "Paper backdrop", paletteSlot: "neutral", material: "paper", status: "observed", evidence: "The matte paper extends across the frame" },
    { kind: "fabric", surface: "Fabric", paletteSlot: "secondary", status: "absent" },
    { kind: "prop", surface: "Raised edge", paletteSlot: "accent", status: "uncertain", evidence: "A blurred edge is too soft to identify" },
  ],
  suitableCategories: ["chain-bracelet", "hand-chain"],
  hasText: false,
  hasWatermark: false,
} satisfies z.input<typeof referenceRecipeSchema>;

export function createFakeProvider(
  settings: ProviderSettings,
  scenarioInput = "ok",
  visionFixture: FakeVisionFixture = ({ qcPassed }) => ({ ok: qcPassed }),
  productBoxFixture?: ProductBox,
): ProviderAdapter {
  const scenario = fakeScenarioSchema.parse(scenarioInput);
  let quotaCalls = 0;
  const admitted = admittedQuotaCalls[settings.id];

  async function beforeCall({ idempotencyKey, attempt, signal }: ProviderCallContext, applyQuota = true) {
    signal?.throwIfAborted();
    await setTimeout(scenario.kind === "slow" ? scenario.value * 1000 : 25, undefined, {
      signal,
    });
    if (applyQuota && scenario.kind === "quota_after" && !admitted.has(idempotencyKey)) {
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
    supportsMask: settings.id === "openai",
    async generate(input, context) {
      const { prompt, edit, inputImages, size } = generateInputSchema.parse(input);
      const started = performance.now();
      if (edit) {
        await beforeCall(context);
        const bytes = await fakeCanvasEdit(inputImages[0], edit.mask, size, edit.operation);
        context.signal?.throwIfAborted();
        return generatedImageSchema.parse({
          image: { bytes, contentType: "image/png" },
          model: settings.imageModel,
          estimatedCostUsd: Number(settings.estimatedImageCostUsd),
          durationMs: Math.round(performance.now() - started),
        });
      }
      // The batch quota fixture exhausts Credits generation so Codex and its QC can finish the batch.
      const key = await beforeCall(context, !prompt.startsWith(generationPromptPrefix) || settings.id === "openai");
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
      const batchQc = prompt.startsWith(qcPromptPrefix);
      const key = await beforeCall(context, !batchQc);
      if (scenario.kind === "invalid_json") {
        throw new InvalidOutput("Fake vision provider returned malformed JSON");
      }
      const sample = createHash("sha256").update(key).digest().readUInt32BE() / 2 ** 32;
      const qcPassed = scenario.kind !== "qc_fail_rate" || sample >= scenario.value;
      const fixture = batchQc ? fakeBatchQc(qcPassed) : prompt.startsWith(productAnalysisPrompt)
        ? fakeProductAnalysis(prompt.slice(productAnalysisPrompt.length).trim())
        : prompt.startsWith(referenceRecipePromptPrefix)
          ? referenceRecipeFixture(prompt)
          : prompt.startsWith(locateProductPrompt)
            ? productBoxFixture ?? fakeProductBox
            : visionFixture({ prompt, qcPassed });
      const parsed = await input.schema.safeParseAsync(fixture);
      if (!parsed.success) {
        throw new InvalidOutput("Fake vision output did not match its schema", {
          cause: parsed.error,
        });
      }
      return parsed.data;
    },
  };
}

async function fakeCanvasEdit(
  source: import("./types.ts").ProviderImage,
  mask: import("./types.ts").ProviderImage | undefined,
  outputSize: z.infer<typeof generateInputSchema>["size"],
  operation: "edit" | "relight" | "extend",
) {
  const size = outputSize === "4:5" ? { width: 1080, height: 1350 } : outputSize;
  try {
    const image = sharp(source.bytes).flatten({ background: "#ffffff" }).toColourspace("srgb");
    if (operation === "extend") {
      const center = await image.clone().resize({ ...size, fit: "inside" }).png().toBuffer();
      return image.resize({ ...size, fit: "cover" }).blur(24)
        .composite([{ input: center, gravity: "centre" }]).png().toBuffer();
    }
    const original = await image.resize({ ...size, fit: "fill" }).png().toBuffer();
    const tint = sharp(original).modulate({ brightness: 1.08, saturation: 0.92, hue: 12 });
    if (!mask) return tint.png().toBuffer();
    const alpha = await sharp(mask.bytes).resize({ ...size, fit: "fill" }).extractChannel("alpha")
      .negate({ alpha: false }).raw().toBuffer();
    const rgb = await tint.removeAlpha().raw().toBuffer();
    const edited = await sharp(rgb, { raw: { ...size, channels: 3 } })
      .joinChannel(alpha, { raw: { ...size, channels: 1 } }).png().toBuffer();
    return sharp(original).composite([{ input: edited }]).png().toBuffer();
  } catch (cause) {
    throw new InvalidOutput("Could not render the fake edit", { cause });
  }
}

function fakeBatchQc(passed: boolean): QcResult {
  const pass = { status: "pass", reason: "No mismatch in this fake QC fixture." } as const;
  const setting = { status: "uncertain", reason: "A hidden part of the setting cannot be compared." } as const;
  const geometry = { status: "fail", reason: "The output changed the outline of the jewelry." } as const;
  return {
    passed,
    fidelity: {
      geometry: passed ? pass : geometry,
      stones: pass,
      setting,
      chain: pass,
      metalColor: pass,
      stoneColors: pass,
      placement: pass,
      scale: pass,
    },
    scene: { artifacts: pass, unwantedMarks: pass, brandColors: pass },
    reasons: passed ? [setting.reason] : [geometry.reason, setting.reason],
  };
}

function fakeProductAnalysis(fixture: string): ProductAnalysis {
  const common: ProductAnalysis = {
    target: {
      description: "A ring centered in the photo",
      confidence: 0.98,
      evidence: ["The ring is centered and in sharp focus."],
      ambiguous: false,
    },
    category: { suggested: "ring", confidence: 0.95 },
    attributes: {
      metalColor: "Gold-toned",
      stones: [{ type: null, color: "Clear", count: 1 }],
      style: "Solitaire",
      dominantColors: ["Gold", "Clear"],
      description: "A gold-toned ring with a single clear stone.",
    },
    incidental: [{ kind: "prop", description: "Display cloth beneath the ring" }],
    uncertainties: ["The stone material cannot be determined from appearance."],
  };
  if (fixture === "Fake fixture: necklace" || fixture === "Fake fixture: earrings") {
    const necklace = fixture.endsWith("necklace");
    const description = necklace ? "A necklace centered in the photo" : "A pair of earrings centered in the photo";
    return {
      ...common,
      target: { ...common.target, description, evidence: [description] },
      attributes: { ...common.attributes, description, style: null },
      incidental: [],
      category: necklace ? { suggested: "necklace", confidence: 0.95 } : {
        suggested: "earrings", confidence: 0.95,
        proposal: { nameAr: "أقراط", nameEn: "Earrings", rules: [{ shotType: "Flat lay", bodyPlacement: null, props: [] }] },
      },
    };
  }
  if (fixture === "Fake fixture: unsupported") {
    return {
      ...common,
      target: {
        description: "A matching pair of earrings",
        confidence: 0.96,
        evidence: ["Both earrings are centered and equally sharp."],
        ambiguous: false,
      },
      category: { suggested: "unsupported", confidence: 0.97 },
      attributes: {
        metalColor: "Silver-toned",
        stones: null,
        style: "Drop",
        dominantColors: ["Silver"],
        description: "A pair of silver-toned drop earrings.",
      },
      incidental: [{ kind: "prop", description: "Display card behind the earrings" }],
      uncertainties: ["The settings are partly hidden."],
    };
  }
  if (fixture === "Fake fixture: ambiguous") {
    return {
      ...common,
      target: {
        description: "The slim ring in the foreground",
        confidence: 0.45,
        evidence: ["The foreground ring is larger, but both pieces are equally sharp."],
        ambiguous: true,
        competingTargets: ["The wide bangle beside the foreground ring"],
      },
      category: { suggested: "uncertain", confidence: 0.5 },
      attributes: {
        metalColor: null,
        stones: null,
        style: null,
        dominantColors: null,
        description: "A slim ring with a partly obscured setting.",
      },
      incidental: [{ kind: "prop", description: "Display cloth behind both pieces" }],
      uncertainties: [
        "The photo does not clearly distinguish the intended piece.",
        "The stone count is unavailable.",
      ],
    };
  }
  return common;
}
