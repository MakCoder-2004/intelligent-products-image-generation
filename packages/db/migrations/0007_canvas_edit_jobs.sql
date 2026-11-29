CREATE TABLE "canvas_edit_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"design_id" uuid NOT NULL,
	"revision" uuid NOT NULL,
	"document" jsonb NOT NULL,
	"request" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"output_key" text,
	"provenance" jsonb,
	"quality" jsonb,
	"version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "canvas_edit_jobs_output_key_unique" UNIQUE("output_key")
);
--> statement-breakpoint
ALTER TABLE "canvas_edit_jobs" ADD CONSTRAINT "canvas_edit_jobs_design_id_canvas_designs_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."canvas_designs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "canvas_edit_jobs_design_id_created_at_index" ON "canvas_edit_jobs" USING btree ("design_id","created_at");