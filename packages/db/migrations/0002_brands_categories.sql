ALTER TABLE "brands" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "category_shot_rules" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;