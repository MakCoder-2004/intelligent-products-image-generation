ALTER TABLE "provider_settings" ADD COLUMN "estimated_image_cost_usd" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "provider_settings" ADD COLUMN "estimated_vision_cost_usd" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD COLUMN "outcome" jsonb;