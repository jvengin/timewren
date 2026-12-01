-- Admin-cronoversigten (#1367): seneste kørsel og 24-timerstal pr. job slås
-- op med job_name = $1 AND started_at >= $2 ORDER BY started_at DESC. Sammen
-- med opbevaringsgrænsen (CRON_LOG_RETENTION_DAYS, cron'en webhook-cleanup)
-- scanner monitoreringssiden ikke længere hele historikken hvert 30. sekund.
--
-- Rent additivt: ét nyt index, ingen kolonner ændres. Idempotent.
CREATE INDEX IF NOT EXISTS "cron_job_logs_job_name_started_at_idx" ON "cron_job_logs" USING btree ("job_name","started_at");
