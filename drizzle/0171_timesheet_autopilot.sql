-- Tidsseddel-autopilot og AI pr. organisation (#1355).
--
-- Rent additivt: to nye tabeller og én ny nullable kolonne på "user".
-- Ingen eksisterende data ændres eller slettes. Idempotent.
--
-- organization_ai_settings: udbyder, model og samtykke pr. organisation.
-- Uden samtykke sender serveren ingen kundetekst (opgaver, mails, kalender-
-- titler, beskrivelser) til en AI-model.
--
-- Ingen backfill af samtykke: en personlig nøgle er ikke organisationens
-- tilvalg. Efter opgradering skal en ejer eller administrator selv slå
-- "AI må behandle organisationens data" til under Indstillinger → AI.
CREATE TABLE IF NOT EXISTS "organization_ai_settings" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"data_consent" boolean DEFAULT false NOT NULL,
	"data_consent_at" timestamp with time zone,
	"data_consent_by" text,
	"provider" varchar(30),
	"model" varchar(100),
	"base_url" varchar(500),
	"api_key" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "time_suggestion_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text,
	"source_key" varchar(200) NOT NULL,
	"decision" varchar(20) NOT NULL,
	"time_entry_id" uuid,
	"confidence" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "timesheet_autopilot_threshold" integer;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "organization_ai_settings" ADD CONSTRAINT "organization_ai_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "organization_ai_settings" ADD CONSTRAINT "organization_ai_settings_data_consent_by_user_id_fk" FOREIGN KEY ("data_consent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "time_suggestion_decisions" ADD CONSTRAINT "time_suggestion_decisions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "time_suggestion_decisions" ADD CONSTRAINT "time_suggestion_decisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "time_suggestion_decisions" ADD CONSTRAINT "time_suggestion_decisions_time_entry_id_time_entries_id_fk" FOREIGN KEY ("time_entry_id") REFERENCES "public"."time_entries"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "time_suggestion_decisions_user_source_uq" ON "time_suggestion_decisions" USING btree ("user_id","source_key");
