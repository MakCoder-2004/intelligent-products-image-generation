CREATE TABLE "product_locations" (
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"box" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "template_application_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"variant_id" uuid,
	"attempt_id" uuid,
	"source_key" text NOT NULL,
	"thumbnail_key" text,
	"design_id" uuid,
	"expected_revision" uuid,
	"previous_version" integer,
	"applied_version" integer,
	"created_design" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	CONSTRAINT "template_application_items_application_id_variant_id_unique" UNIQUE("application_id","variant_id"),
	CONSTRAINT "template_application_items_application_id_source_key_unique" UNIQUE("application_id","source_key")
);
--> statement-breakpoint
CREATE TABLE "template_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid,
	"template_name" text NOT NULL,
	"document" jsonb NOT NULL,
	"brand_id" uuid NOT NULL,
	"scope" jsonb NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"total" integer NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "design_templates" ADD COLUMN "preview_key" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "name_ar" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "name_en" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "price" numeric(14, 6);--> statement-breakpoint
ALTER TABLE "product_locations" ADD CONSTRAINT "product_locations_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_application_items" ADD CONSTRAINT "template_application_items_application_id_template_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."template_applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_application_items" ADD CONSTRAINT "template_application_items_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_application_items" ADD CONSTRAINT "template_application_items_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_application_items" ADD CONSTRAINT "template_application_items_design_id_canvas_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."canvas_designs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_applications" ADD CONSTRAINT "template_applications_template_id_design_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."design_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_applications" ADD CONSTRAINT "template_applications_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "template_applications_brand_id_created_at_index" ON "template_applications" USING btree ("brand_id","created_at");