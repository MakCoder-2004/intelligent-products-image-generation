import { usdSchema } from "@ipig/db/ledger";
import { z } from "zod";
import { prepareEditPng, preparePortraitPng } from "./image-output.ts";
import {
  BillingError,
  generateInputSchema,
  generatedImageSchema,
  InvalidOutput,
  providerImageSchema,
  QuotaExceeded,
  RateLimited,
  Transient,
  visionInputSchema,
  type ProviderAdapter,
  type ProviderCallContext,
  type ProviderSettings,
} from "./types.ts";

const defaultBaseUrl = "https://api.openai.com/v1";
const openAIEnvSchema = z.object({
  OPENAI_BASE_URL: z.url({ protocol: /^https?$/ }).default(defaultBaseUrl),
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
  OPENAI_IMAGE_SIZE: z.enum(["1024x1280", "1024x1536"]).default("1024x1280"),
});

export const openAISettingsSchema = z.object({
  OPENAI_IMAGE_MODEL: z.string().trim().min(1).optional(),
  OPENAI_VISION_MODEL: z.string().trim().min(1).optional(),
  OPENAI_IMAGE_COST_USD: usdSchema.optional(),
  OPENAI_VISION_COST_USD: usdSchema.optional(),
});

const editOrGenerateSchema = generateInputSchema.extend({
  inputImages: z.array(providerImageSchema),
});
const imageResponseSchema = z.object({ data: z.tuple([z.object({ b64_json: z.base64() })]) });
const visionResponseSchema = z.object({
  status: z.literal("completed"),
  output: z.array(
    z.object({
      type: z.string(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
    }),
  ),
});
const errorResponseSchema = z.object({
  error: z.object({
    code: z.string().nullish(),
    type: z.string().nullish(),
  }),
});
const quotaCodes = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);
const billingCodes = new Set([
  "billing_error",
  "billing_hard_limit_reached",
  "billing_not_active",
  "billing_required",
  "payment_required",
  "invalid_api_key",
]);

function apiError(status: number, body: unknown) {
  const details = errorResponseSchema.safeParse(body);
  const codes = details.success ? [details.data.error.code, details.data.error.type] : [];
  if (status >= 500 || status === 408)
    return new Transient(`OpenAI request failed (HTTP ${status})`);
  if ([401, 402, 403].includes(status) || codes.some((code) => code && billingCodes.has(code))) {
    return new BillingError(`OpenAI authorization or billing failed (HTTP ${status})`);
  }
  if (status === 429 && codes.some((code) => code && quotaCodes.has(code))) {
    return new QuotaExceeded("OpenAI quota exceeded (HTTP 429)");
  }
  if (status === 429) return new RateLimited("OpenAI rate limited the request (HTTP 429)");
  return new InvalidOutput(`OpenAI rejected the request (HTTP ${status})`);
}

export function createOpenAIProvider(
  settings: ProviderSettings,
  env: Readonly<Record<string, string | undefined>> = process.env,
  request: typeof fetch = fetch,
): ProviderAdapter {
  const config = openAIEnvSchema.parse(env);
  const baseUrl = config.OPENAI_BASE_URL.replace(/\/+$/, "");

  async function post(path: string, payload: FormData | object, context: ProviderCallContext) {
    context.signal?.throwIfAborted();
    if (!config.OPENAI_API_KEY && baseUrl === defaultBaseUrl && request === fetch) {
      throw new BillingError("OpenAI API key is missing");
    }
    const multipart = payload instanceof FormData;
    const headers = new Headers({ "Idempotency-Key": context.idempotencyKey });
    if (config.OPENAI_API_KEY) headers.set("Authorization", `Bearer ${config.OPENAI_API_KEY}`);
    if (!multipart) headers.set("Content-Type", "application/json");

    let response: Response;
    try {
      response = await request(`${baseUrl}/${path}`, {
        method: "POST",
        headers,
        body: multipart ? payload : JSON.stringify(payload),
        signal: context.signal,
      });
    } catch (cause) {
      context.signal?.throwIfAborted();
      throw new Transient("Could not reach OpenAI", { cause });
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (cause) {
      context.signal?.throwIfAborted();
      if (!response.ok) throw apiError(response.status, undefined);
      if (!(cause instanceof SyntaxError))
        throw new Transient("OpenAI response was interrupted", { cause });
      throw new InvalidOutput("OpenAI returned malformed JSON", { cause });
    }
    if (!response.ok) throw apiError(response.status, body);
    return body;
  }

  return {
    id: "openai",
    supportsMask: true,
    async generate(input, context) {
      const started = performance.now();
      const { inputImages, prompt, size, edit } = editOrGenerateSchema.parse(input);
      const requestedSize = size === "4:5" ? config.OPENAI_IMAGE_SIZE
        : size.width === size.height ? "1024x1024"
        : size.width > size.height ? "1536x1024"
        : size.width / size.height < 0.8 ? "1024x1536" : config.OPENAI_IMAGE_SIZE;
      const options = {
        model: settings.imageModel,
        prompt: [
          prompt,
          ...(size === "4:5" ? ["Portrait 4:5."] : [`Compose for the central ${size.width}:${size.height} framing.`]),
          "Preserve the product's stones, shape, setting, chain type and metal color. Do not render text or logos.",
          ...(size === "4:5" && requestedSize === "1024x1536"
            ? ["Keep the product within the central 4:5 crop."]
            : []),
        ].join("\n"),
        size: requestedSize,
        quality: "medium",
        output_format: "png",
        n: "1",
      };
      let body: unknown;
      if (inputImages.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(options)) form.set(key, value);
        inputImages.forEach(({ bytes, contentType }, index) => {
          const extension = contentType.split("/")[1];
          form.append(
            "image[]",
            new Blob([new Uint8Array(bytes)], { type: contentType }),
            `input-${index + 1}.${extension}`,
          );
        });
        if (edit?.mask) {
          form.set("mask", new Blob([new Uint8Array(edit.mask.bytes)], { type: "image/png" }), "mask.png");
        }
        body = await post("images/edits", form, context);
      } else {
        body = await post("images/generations", { ...options, n: 1 }, context);
      }
      const parsed = imageResponseSchema.safeParse(body);
      if (!parsed.success) throw new InvalidOutput("OpenAI returned an invalid image response");
      const bytes = Buffer.from(parsed.data.data[0].b64_json, "base64");
      const result = size === "4:5" ? await preparePortraitPng(bytes) : await prepareEditPng(bytes, size);
      return generatedImageSchema.parse({
        ...result,
        metadata: { ...result.metadata, requestedSize },
        model: settings.imageModel,
        estimatedCostUsd: Number(settings.estimatedImageCostUsd),
        durationMs: Math.round(performance.now() - started),
      });
    },
    async analyze({ schema, ...input }, context) {
      const { images, prompt } = visionInputSchema.parse(input);
      const body = await post(
        "responses",
        {
          model: settings.visionModel,
          store: false,
          input: [
            {
              role: "user",
              content: [
                { type: "input_text", text: prompt },
                ...images.map(({ bytes, contentType }) => ({
                  type: "input_image",
                  image_url: `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`,
                  detail: "auto",
                })),
              ],
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "vision_result",
              strict: false,
              schema: z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }),
            },
          },
        },
        context,
      );
      const parsed = visionResponseSchema.safeParse(body);
      if (!parsed.success)
        throw new InvalidOutput("OpenAI returned an incomplete or invalid vision response");
      const text = parsed.data.output
        .filter((item) => item.type === "message")
        .flatMap((item) => item.content ?? [])
        .find((part) => part.type === "output_text")?.text;
      let value: unknown;
      try {
        value = JSON.parse(text ?? "");
      } catch (cause) {
        throw new InvalidOutput("OpenAI returned malformed vision JSON", { cause });
      }
      const result = schema.safeParse(value);
      if (!result.success)
        throw new InvalidOutput("OpenAI vision JSON did not match the requested schema");
      return result.data;
    },
  };
}
