-- E-faktura (OIOUBL 2.1 og Peppol BIS 3, #1359): kundens elektroniske
-- adresse og momsbehandling, og virksomhedens egen Peppol-adresse.
--
--   clients.gln              EAN/GLN-lokationsnummer (13 cifre), offentlige kunder
--   clients.peppol_id        Peppol-deltager-id, "0184:12345678"
--   clients.buyer_reference  kundens reference (ordrenr./ATT), kræves af det offentlige
--   clients.vat_treatment    NULL/standard, reverse_charge (omvendt betalingspligt, EU)
--                            eller export (uden for EU); de to sidste giver 0 % moms
--   company_profiles.peppol_id  virksomhedens Peppol-adresse, når den ikke er CVR
--   invoices.vat_treatment   fakturaens egen momsbehandling, kopieret fra kunden ved
--                            oprettelse og fulgt, mens fakturaen er kladde; en udstedt
--                            faktura ændrer derfor aldrig beløb, når kunden ændres
--
-- Rent additivt: nullable kolonner uden default, så eksisterende kunder og
-- fakturaer er uændrede (NULL = standardmoms som før). Idempotent.
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "gln" varchar(13);
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "peppol_id" varchar(64);
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "buyer_reference" varchar(100);
ALTER TABLE "clients" ADD COLUMN IF NOT EXISTS "vat_treatment" varchar(20);
ALTER TABLE "company_profiles" ADD COLUMN IF NOT EXISTS "peppol_id" varchar(64);
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "vat_treatment" varchar(20);
