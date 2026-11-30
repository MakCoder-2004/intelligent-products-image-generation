CREATE TABLE "studio_preferences" (
	"id" text PRIMARY KEY NOT NULL,
	"primary_provider" "provider" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
