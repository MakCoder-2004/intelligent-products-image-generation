import type {
  StoredExportOptions,
  LegacyProductAttributes,
  ProductAnalysisState,
  ProviderState,
  StyleRecipe,
  VariantReason,
} from "@ipig/core";
import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import type { RegenerationRequest } from "./review-input.ts";
import type { StoredImage, StoredObject } from "./storage.ts";
import type { StoredCanvasEdit } from "@ipig/canvas/ai-edit";
import type { CanvasDocument } from "@ipig/canvas/schema";
import type { QcResult } from "@ipig/core";
import type { TemplateDocument } from "@ipig/canvas/templates";

export const provider = pgEnum("provider", ["openai", "codex"]);
export const extractionStatus = pgEnum("extraction_status", [
  "pending",
  "running",
  "completed",
  "failed",
]);
export const batchStatus = pgEnum("batch_status", [
  "queued",
  "running",
  "completed",
  "failed",
  "canceled",
  "paused",
]);
export const variantStatus = pgEnum("variant_status", [
  "queued",
  "running",
  "completed",
  "failed",
  "canceled",
  "review",
]);
export const attemptStatus = pgEnum("attempt_status", ["running", "succeeded", "failed"]);
export const qcStatus = pgEnum("qc_status", ["passed", "failed"]);
export const reviewAction = pgEnum("review_action", ["approve", "reject", "regenerate"]);
export const spendStatus = pgEnum("spend_status", ["reserved", "recorded", "released"]);

const id = () => uuid("id").defaultRandom().primaryKey();
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date());
const usd = (name: string) => numeric(name, { precision: 12, scale: 6 });

type Palette = Partial<Record<"primary" | "secondary" | "neutral" | "accent", string>>;
type Font = StoredObject & { family: string; weight?: number; style?: string };

export const brands = pgTable("brands", {
  id: id(),
  name: text("name").notNull(),
  palette: jsonb("palette").$type<Palette>().default({}).notNull(),
  moodWords: jsonb("mood_words").$type<string[]>().default([]).notNull(),
  doRules: jsonb("do_rules").$type<string[]>().default([]).notNull(),
  dontRules: jsonb("dont_rules").$type<string[]>().default([]).notNull(),
  logo: jsonb("logo").$type<StoredObject>(),
  fonts: jsonb("fonts").$type<Font[]>().default([]).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const categories = pgTable("categories", {
  id: id(),
  slug: text("slug").notNull().unique(),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const categoryShotRules = pgTable(
  "category_shot_rules",
  {
    id: id(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    shotType: text("shot_type").notNull(),
    bodyPlacement: text("body_placement"),
    props: jsonb("props").$type<string[]>().default([]).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    enabled: boolean("enabled").default(true).notNull(),
  },
  (table) => [unique().on(table.categoryId, table.shotType)],
);

export const references = pgTable(
  "references",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id),
    image: jsonb("image").$type<StoredImage>().notNull(),
    extractionStatus: extractionStatus("extraction_status").default("pending").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    fileName: text("file_name"),
    extractionProvider: provider("extraction_provider"),
    extractionJobId: uuid("extraction_job_id").unique(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [index().on(table.brandId)],
);

export const referenceCategories = pgTable(
  "reference_categories",
  {
    referenceId: uuid("reference_id")
      .notNull()
      .references(() => references.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.referenceId, table.categoryId] })],
);

export const styleRecipes = pgTable("style_recipes", {
  id: id(),
  referenceId: uuid("reference_id")
    .notNull()
    .unique()
    .references(() => references.id, { onDelete: "cascade" }),
  recipe: jsonb("recipe").$type<StyleRecipe>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  provider: provider("provider"),
  model: text("model"),
  estimatedCostUsd: numeric("estimated_cost_usd", { precision: 14, scale: 6 }),
});

export const products = pgTable(
  "products",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id),
    sku: text("sku").notNull(),
    image: jsonb("image").$type<StoredImage>().notNull(),
    suggestedCategoryId: uuid("suggested_category_id").references(() => categories.id),
    categoryConfidence: doublePrecision("category_confidence"),
    categoryId: uuid("category_id").references(() => categories.id),
    attributes: jsonb("attributes")
      .$type<LegacyProductAttributes | ProductAnalysisState>()
      .default({})
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    nameAr: text("name_ar"),
    nameEn: text("name_en"),
    price: numeric("price", { precision: 14, scale: 6 }),
  },
  (table) => [unique().on(table.brandId, table.sku), unique().on(table.brandId, table.id)],
);

export const batches = pgTable(
  "batches",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id),
    variantsPerProduct: integer("variants_per_product").notNull(),
    primaryProvider: provider("primary_provider").notNull(),
    fallbackProvider: provider("fallback_provider"),
    visionProvider: provider("vision_provider").notNull(),
    status: batchStatus("status").default("queued").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    name: text("name"),
    routerState: jsonb("router_state").$type<Pick<ProviderState, "batchProvider" | "disabledProviders">>(),
  },
  (table) => [unique().on(table.brandId, table.id)],
);

export const batchProducts = pgTable(
  "batch_products",
  {
    batchId: uuid("batch_id").notNull(),
    productId: uuid("product_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.batchId, table.productId] }),
    foreignKey({
      name: "batch_products_brand_batch_fk",
      columns: [table.brandId, table.batchId],
      foreignColumns: [batches.brandId, batches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "batch_products_brand_product_fk",
      columns: [table.brandId, table.productId],
      foreignColumns: [products.brandId, products.id],
    }),
  ],
);

export const variants = pgTable(
  "variants",
  {
    id: id(),
    batchId: uuid("batch_id").notNull(),
    productId: uuid("product_id").notNull(),
    referenceId: uuid("reference_id")
      .notNull()
      .references(() => references.id),
    position: integer("position").notNull(),
    promptSnapshot: text("prompt_snapshot").notNull(),
    status: variantStatus("status").default("queued").notNull(),
    selectedAttemptId: uuid("selected_attempt_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    plannerReasons: jsonb("planner_reasons").$type<VariantReason[]>().default([]).notNull(),
    generationJobId: uuid("generation_job_id"),
    generationInput: jsonb("generation_input").$type<{
      productImageKey: string;
      referenceImageKey: string;
      qcPrompt: string;
      qcJobId?: string;
      usedReferenceIds?: string[];
      regeneration?: {
        request: RegenerationRequest;
        afterAttemptNumber: number;
        provider?: (typeof provider.enumValues)[number];
        reference?: {
          id: string;
          imageKey: string;
          promptSnapshot: string;
          qcPrompt: string;
          plannerReasons: VariantReason[];
        };
        refusal?: string;
      };
    }>(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "variants_batch_product_fk",
      columns: [table.batchId, table.productId],
      foreignColumns: [batchProducts.batchId, batchProducts.productId],
    }),
    foreignKey({
      name: "variants_selected_attempt_fk",
      columns: [table.id, table.selectedAttemptId],
      foreignColumns: [attempts.variantId, attempts.id],
    }),
    unique().on(table.batchId, table.productId, table.position),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id),
    provider: provider("provider").notNull(),
    model: text("model").notNull(),
    status: attemptStatus("status").default("running").notNull(),
    estimatedCostUsd: usd("estimated_cost_usd").notNull(),
    durationMs: integer("duration_ms"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    output: jsonb("output").$type<StoredImage>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    kind: text("kind", { enum: ["initial", "regeneration"] }).default("initial").notNull(),
    number: integer("number"),
    nextProvider: provider("next_provider"),
  },
  (table) => [unique().on(table.variantId, table.id), unique().on(table.variantId, table.number)],
);

export const qcResults = pgTable("qc_results", {
  id: id(),
  attemptId: uuid("attempt_id")
    .notNull()
    .unique()
    .references(() => attempts.id),
  status: qcStatus("status").notNull(),
  score: integer("score"),
  details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: createdAt(),
});

export const reviewDecisions = pgTable(
  "review_decisions",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id),
    attemptId: uuid("attempt_id"),
    action: reviewAction("action").notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
    note: text("note"),
  },
  (table) => [
    index().on(table.variantId),
    foreignKey({
      name: "review_decisions_variant_attempt_fk",
      columns: [table.variantId, table.attemptId],
      foreignColumns: [attempts.variantId, attempts.id],
    }),
  ],
);

export const spendLedger = pgTable(
  "spend_ledger",
  {
    id: id(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    provider: provider("provider").notNull(),
    model: text("model").notNull(),
    operation: text("operation").notNull(),
    batchId: uuid("batch_id").references(() => batches.id),
    attemptId: uuid("attempt_id").references(() => attempts.id),
    status: spendStatus("status").default("reserved").notNull(),
    estimatedCostUsd: usd("estimated_cost_usd").notNull(),
    actualCostUsd: usd("actual_cost_usd"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    outcome: jsonb("outcome"),
  },
  (table) => [index().on(table.provider, table.createdAt)],
);

export const providerSettings = pgTable("provider_settings", {
  id: id(),
  provider: provider("provider").notNull().unique(),
  imageModel: text("image_model"),
  visionModel: text("vision_model"),
  budgetCapUsd: usd("budget_cap_usd"),
  concurrencyLimit: integer("concurrency_limit").default(1).notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  estimatedImageCostUsd: usd("estimated_image_cost_usd"),
  estimatedVisionCostUsd: usd("estimated_vision_cost_usd"),
});

export const studioPreferences = pgTable("studio_preferences", {
  id: text("id").primaryKey(),
  primaryProvider: provider("primary_provider").notNull(),
  updatedAt: updatedAt(),
});

type CanvasProvenance = {
  provider: "openai" | "codex";
  model?: string;
  estimatedCostUsd?: number;
  attempts?: number;
  qc?: { status: "passed" | "failed"; score?: number; reasons?: string[] };
};

export const canvasDesigns = pgTable("canvas_designs", {
  id: id(),
  sourceKey: text("source_key").notNull().unique(),
  variantId: uuid("variant_id").references(() => variants.id, { onDelete: "set null" }),
  attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "set null" }),
  provenance: jsonb("provenance").$type<CanvasProvenance>(),
  baseDocument: jsonb("base_document").notNull(),
  currentVersion: integer("current_version").default(1).notNull(),
  revision: uuid("revision").defaultRandom().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const designVersions = pgTable(
  "design_versions",
  {
    designId: uuid("design_id").notNull().references(() => canvasDesigns.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    name: text("name"),
    document: jsonb("document").notNull(),
    author: text("author"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.designId, table.number] })],
);

export const designTemplates = pgTable(
  "design_templates",
  {
    id: id(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    document: jsonb("document").notNull(),
    placeholders: jsonb("placeholders").$type<string[]>().default([]).notNull(),
    safeAreas: jsonb("safe_areas").$type<{ x: number; y: number; width: number; height: number }[]>()
      .default([]).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    previewKey: text("preview_key"),
  },
  (table) => [unique().on(table.brandId, table.name)],
);

export const fontAssets = pgTable(
  "font_assets",
  {
    id: id(),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }),
    family: text("family").notNull(),
    weight: integer("weight").default(400).notNull(),
    style: text("style").default("normal").notNull(),
    file: jsonb("file").$type<StoredObject>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index().on(table.brandId)],
);

export const elementAssets = pgTable(
  "element_assets",
  {
    id: id(),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["logo", "sticker", "effect"] }).notNull(),
    file: jsonb("file").$type<StoredObject>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index().on(table.brandId)],
);

export const batchEvents = pgTable("batch_events", {
  id: id(),
  batchId: uuid("batch_id").notNull().references(() => batches.id, { onDelete: "cascade" }),
  type: text("type", { enum: ["provider_switch", "provider_refused"] }).notNull(),
  from: provider("from_provider").notNull(),
  to: provider("to_provider").notNull(),
  reason: text("reason").notNull(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index().on(table.batchId, table.at)]);

export const canvasEditJobs = pgTable("canvas_edit_jobs", {
  id: id(),
  designId: uuid("design_id").notNull().references(() => canvasDesigns.id, { onDelete: "cascade" }),
  revision: uuid("revision").notNull(),
  document: jsonb("document").$type<CanvasDocument>().notNull(),
  request: jsonb("request").$type<StoredCanvasEdit>().notNull(),
  status: text("status", { enum: ["queued", "completed", "failed"] }).default("queued").notNull(),
  error: text("error"),
  outputKey: text("output_key").unique(),
  provenance: jsonb("provenance").$type<CanvasProvenance>(),
  quality: jsonb("quality").$type<QcResult>(),
  version: integer("version"),
  createdAt: createdAt(),
}, (table) => [index().on(table.designId, table.createdAt)]);

export const exports = pgTable("exports", {
  id: id(),
  brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  batchId: uuid("batch_id").references(() => batches.id, { onDelete: "cascade" }),
  variantIds: uuid("variant_ids").array(),
  options: jsonb("options").$type<StoredExportOptions>().notNull(),
  status: text("status", { enum: ["queued", "running", "ready", "failed"] }).default("queued").notNull(),
  done: integer("done").default(0).notNull(),
  total: integer("total").notNull(),
  fileKey: text("file_key"),
  stagingKey: text("staging_key"),
  itemCount: integer("item_count").default(0).notNull(),
  error: text("error", { enum: ["empty", "failed", "stale"] }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index().on(table.brandId, table.createdAt)]);

export const productLocations = pgTable("product_locations", {
  attemptId: uuid("attempt_id").primaryKey().references(() => attempts.id, { onDelete: "cascade" }),
  box: jsonb("box").$type<{ x: number; y: number; width: number; height: number }>().notNull(),
  createdAt: createdAt(),
});

export const templateApplications = pgTable("template_applications", {
  id: id(),
  templateId: uuid("template_id").references(() => designTemplates.id, { onDelete: "set null" }),
  templateName: text("template_name").notNull(),
  document: jsonb("document").$type<TemplateDocument>().notNull(),
  brandId: uuid("brand_id").notNull().references(() => brands.id),
  scope: jsonb("scope").notNull(),
  status: text("status", { enum: ["running", "completed", "undone"] }).default("running").notNull(),
  total: integer("total").notNull(),
  done: integer("done").default(0).notNull(),
  failed: integer("failed").default(0).notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [index().on(table.brandId, table.createdAt)]);

export const templateApplicationItems = pgTable("template_application_items", {
  id: id(),
  applicationId: uuid("application_id").notNull().references(() => templateApplications.id, { onDelete: "cascade" }),
  variantId: uuid("variant_id").references(() => variants.id, { onDelete: "set null" }),
  attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "set null" }),
  sourceKey: text("source_key").notNull(),
  thumbnailKey: text("thumbnail_key"),
  designId: uuid("design_id").references(() => canvasDesigns.id, { onDelete: "set null" }),
  expectedRevision: uuid("expected_revision"),
  previousVersion: integer("previous_version"),
  appliedVersion: integer("applied_version"),
  createdDesign: boolean("created_design").default(false).notNull(),
  status: text("status", { enum: ["queued", "applied", "failed", "undone", "kept"] }).default("queued").notNull(),
}, (table) => [
  unique().on(table.applicationId, table.variantId),
  unique().on(table.applicationId, table.sourceKey),
]);
