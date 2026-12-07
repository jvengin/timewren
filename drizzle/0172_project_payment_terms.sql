-- Betalingsbetingelser og fakturatekst pr. projekt.
--
-- Rent additivt: to nullable kolonner på "projects". null = som før
-- (kundens betingelser → skabelonens → 14 dage, ingen fast tekst).
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "payment_terms_days" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "invoice_note" text;
