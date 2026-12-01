-- Adminpanelet (#1368): to indexes til læsninger, der i dag scanner hele
-- tabellen.
--
-- sent_emails.sent_at: mailhelbred (monitorering, webhooks-fanen, ugentlig
-- digest og sundhedsscoren) filtrerer på et tidsvindue over sent_at.
-- admin_activity_logs (target_user_id, created_at): brugerens tidslinje
-- henter auditrækker for én bruger, nyeste først, med LIMIT.
--
-- Rent additivt: to nye indexes, ingen kolonner ændres. Idempotent.
CREATE INDEX IF NOT EXISTS "sent_emails_sent_at_idx" ON "sent_emails" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_activity_logs_target_user_created_at_idx" ON "admin_activity_logs" USING btree ("target_user_id","created_at");
