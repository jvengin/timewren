-- Adminbrugerlisten (#1369) slår seneste aktivitet op pr. bruger i "session"
-- ("userId"). Migration 0017 oprettede "session_userId_idx" og
-- "session_token_idx", men de stod ikke i schema.ts, så databaser oprettet
-- fra 0160-bootstrappen (nye installationer, også TimeWren) har ingen af dem.
-- Her kommer de med igen under de samme navne: på databaser fra før
-- bootstrappen findes de allerede, og IF NOT EXISTS gør intet.
--
-- Rent additivt: to indexes, ingen kolonner ændres. Idempotent.
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" USING btree ("userId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "session_token_idx" ON "session" USING btree ("token");
