ALTER TYPE "public"."variant_status" ADD VALUE 'review';--> statement-breakpoint
CREATE TABLE "batch_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"type" text NOT NULL,
	"from_provider" "provider" NOT NULL,
	"to_provider" "provider" NOT NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "kind" text DEFAULT 'initial' NOT NULL;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "number" integer;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "next_provider" "provider";--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "router_state" jsonb;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "planner_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "generation_job_id" uuid;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "generation_input" jsonb;--> statement-breakpoint
ALTER TABLE "batch_events" ADD CONSTRAINT "batch_events_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batch_events_batch_id_at_index" ON "batch_events" USING btree ("batch_id","at");--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_variant_id_number_unique" UNIQUE("variant_id","number");