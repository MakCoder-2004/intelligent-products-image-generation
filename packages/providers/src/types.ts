import type { ProviderId } from "@ipig/core";
import { z } from "zod";

export const providerErrorKindSchema = z.enum([
  "QuotaExceeded",
  "BillingError",
  "RateLimited",
  "Transient",
  "InvalidOutput",
  "BudgetCapReached",
  "NeedsReconciliation",
]);
export type ProviderErrorKind = z.infer<typeof providerErrorKindSchema>;

abstract class ProviderError extends Error {
  abstract readonly kind: ProviderErrorKind;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class QuotaExceeded extends ProviderError {
  readonly kind = "QuotaExceeded";
}
export class BillingError extends ProviderError {
  readonly kind = "BillingError";
}
export class RateLimited extends ProviderError {
  readonly kind = "RateLimited";
}
export class Transient extends ProviderError {
  readonly kind = "Transient";
}
export class InvalidOutput extends ProviderError {
  readonly kind = "InvalidOutput";
}
export class BudgetCapReached extends ProviderError {
  readonly kind = "BudgetCapReached";
}
export class NeedsReconciliation extends ProviderError {
  readonly kind = "NeedsReconciliation";
}

export const providerErrors = {
  QuotaExceeded,
  BillingError,
  RateLimited,
  Transient,
  InvalidOutput,
  BudgetCapReached,
  NeedsReconciliation,
};

export function getProviderErrorKind(error: unknown): ProviderErrorKind | undefined {
  return error instanceof ProviderError ? error.kind : undefined;
}

export function isRetryable(kind: ProviderErrorKind) {
  return kind === "RateLimited" || kind === "Transient";
}

export type ProviderCallContext = {
  idempotencyKey: string;
  attempt: number;
  signal?: AbortSignal;
};

const bytesSchema = z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength > 0);
export const providerImageSchema = z.object({
  bytes: bytesSchema,
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
});
export type ProviderImage = z.infer<typeof providerImageSchema>;

const editDimension = z.int().min(1).max(4096);
export const generateInputSchema = z.object({
  inputImages: z.array(providerImageSchema).min(1),
  prompt: z.string().trim().min(1),
  size: z.union([z.literal("4:5"), z.strictObject({ width: editDimension, height: editDimension })]),
  edit: z.strictObject({
    operation: z.enum(["edit", "relight", "extend"]),
    mask: providerImageSchema.extend({ contentType: z.literal("image/png") }).optional(),
  }).optional(),
});
export const generatedImageSchema = z.object({
  image: providerImageSchema,
  model: z.string().trim().min(1),
  estimatedCostUsd: z.number().nonnegative(),
  durationMs: z.int().nonnegative(),
  metadata: z.object({
    nativeWidth: z.int().positive(),
    nativeHeight: z.int().positive(),
    requestedSize: z.string().optional(),
  }).optional(),
});
export const visionInputSchema = z.object({
  images: z.array(providerImageSchema).min(1),
  prompt: z.string().trim().min(1),
});

export interface ImageProvider {
  readonly id: ProviderId;
  readonly supportsMask?: boolean;
  generate(
    input: z.input<typeof generateInputSchema>,
    context: ProviderCallContext,
  ): Promise<z.output<typeof generatedImageSchema>>;
}

export interface VisionProvider {
  readonly id: ProviderId;
  analyze<T>(
    input: z.input<typeof visionInputSchema> & { schema: z.ZodType<T> },
    context: ProviderCallContext,
  ): Promise<T>;
}

export type ProviderAdapter = ImageProvider & VisionProvider;

export type ProviderSettings = {
  id: ProviderId;
  enabled: boolean;
  imageModel: string;
  visionModel: string;
  estimatedImageCostUsd: string;
  estimatedVisionCostUsd: string;
  concurrencyLimit: number;
};
