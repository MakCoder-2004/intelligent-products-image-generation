ALTER TABLE "references" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "references" ADD COLUMN "extraction_provider" "provider";--> statement-breakpoint
ALTER TABLE "references" ADD COLUMN "extraction_job_id" uuid;--> statement-breakpoint
ALTER TABLE "references" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "style_recipes" ADD COLUMN "provider" "provider";--> statement-breakpoint
ALTER TABLE "style_recipes" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "style_recipes" ADD COLUMN "estimated_cost_usd" numeric(14, 6);--> statement-breakpoint
ALTER TABLE "references" ADD CONSTRAINT "references_extraction_job_id_unique" UNIQUE("extraction_job_id");