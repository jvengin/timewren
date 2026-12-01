# E-invoice: OIOUBL 2.1 and Peppol BIS Billing 3.0 (#1359)

Tech radar move #7 ([tech-radar.md](../tech-radar.md)). This is the first step: generate valid XML for an issued invoice and let the user download it. Sending through a Peppol access point is a separate decision (a new data processor) and is not built.

User documentation: `content/docs/<lang>/integrations/einvoice.mdx` (TimeWren docs, all four languages).

## Why now

- From 1 March 2027 Danish businesses using a registered digital bookkeeping system are enrolled in Nemhandel by default (opt-out), and e-invoice becomes the first sending option (BEK nr 811 of 22 September 2026; [Peppol.nu](https://www.peppol.nu/en/news-items/oioubl-to-peppol-denmark-nemhandel-2027/)). There is no general B2B mandate.
- B2G invoices already go through Nemhandel.
- OIOUBL 3.0 was cancelled. The successor is Nemhandel BIS 4 on Peppol BIS 4: phase-in May to November 2028, OIOUBL phased out by about May 2029 ([Peppol.nu](https://www.peppol.nu/en/news-items/oioubl-to-peppol-denmark-nemhandel-2027/), [Banqup](https://www.banqup.com/resources/blog/the-danish-pivot-why-an-e-invoicing-pioneer-is-rewriting-its-own-rulebook)). Until then OIOUBL 2.1 is the Danish standard, and registered systems must read both OIOUBL and Peppol BIS.
- Peppol BIS 3 is the pan-European format, so TimeWren users outside Denmark get the same feature.

## What is built

| Part | Where |
| --- | --- |
| Format-neutral model, VAT rules, readiness checks | `src/lib/einvoice/model.ts` |
| Peppol BIS Billing 3.0 writer | `src/lib/einvoice/peppol.ts` |
| OIOUBL 2.1 writer | `src/lib/einvoice/oioubl.ts` |
| Entry point, file name | `src/lib/einvoice/render.ts` |
| Invoice to model (same data as the PDF) | `src/lib/einvoice/source.ts` |
| Download route | `GET /api/invoices/[id]/einvoice?format=peppol\|oioubl` |
| Button on the invoice page | `src/components/invoices/EInvoiceDownload.tsx` |
| Client fields on new/edit client | `src/components/clients/EInvoiceFields.tsx` |
| Company Peppol ID | Settings, Company (VAT card) |
| Official validators | `scripts/einvoice/validate.sh`, `scripts/einvoice/EInvoiceValidator.java` |
| CI | `.github/workflows/einvoice-validation.yml` |

### Data (migration 0170, additive)

- `clients.gln` (13 digits), `clients.peppol_id` (`0184:12345678`), `clients.buyer_reference` (order no. or ATT reference), `clients.vat_treatment` (`NULL`/`standard`, `reverse_charge`, `export`).
- `company_profiles.peppol_id`, only when the seller's Peppol address is not its CVR.
- `invoices.vat_treatment`: the invoice's own VAT treatment, copied from the client when the invoice is created, imported, generated from a recurring template or by a klippekort renewal (credit notes copy the original's, and its template), and kept in step with the client while the invoice is a draft (`clients.update`). The insert reads the client row `FOR SHARE` and the client update moves every draft that differs, so two concurrent updates or an update racing a new invoice cannot leave a draft on the old treatment. An issued invoice therefore never changes amount when the client's treatment changes later, and a credit note always credits what was invoiced. The PDF, the send review and the XML all read this column, not the client's.

All columns are nullable without defaults. Existing clients and invoices behave as before (NULL = standard VAT). The client update only writes the e-invoice fields the caller sent, so mobile, extension and MCP updates never clear them.

### Rules the generator follows

- **Same figures as the PDF.** Lines are the subtotal, VAT is the template rate when the company is VAT registered, and `invoicePdfTotals` applies the same VAT treatment. Both round VAT and total to whole øre with the same function (`round2`, half away from zero on the decimal value, so a credit note rounds like its invoice and 906.25 kr. at 0.24 % gives 2.18 kr., not the 2.17 a plain float rounding gives). A unit test checks VAT and total against `invoicePdfTotals` for every fixture, without extra rounding in the test.
- **VAT categories.** Standard: `S` / `StandardRated`. A 0 % template rate for a VAT registered seller: `Z` / `ZeroRated` (`S` must have a rate above 0, BR-S-05 / F-LIB382). Reverse charge: `AE` / `ReverseCharge` (0 %, needs both VAT numbers). Export: `G` / `ZeroRated`. Seller not VAT registered: `O` / `ZeroRated`, and no VAT numbers on the document (BR-O-02). The PDF prints "Omvendt betalingspligt" or the export note.
- **Units.** Time lines and klippekort lines are hours (`HUR`); other lines are units (`C62`).
- **Line arithmetic.** Quantity times price must equal the line amount. Stored two-decimal figures that do not multiply exactly get a four-decimal price (written with all four decimals, PEPPOL-EN16931-R120), and as a last resort the line becomes 1 x amount.
- **Discounts.** A negative line has a positive price and a negative quantity (BR-27).
- **Credit notes** become a UBL `CreditNote` with positive amounts and a `BillingReference` to the original invoice number.
- **Addresses.** The seller's Peppol address is its Peppol ID, else its CVR (0184). The buyer's is its Peppol ID, GLN (0088) or CVR (0184), in that order. Email is not a Peppol scheme, so a foreign buyer without a Peppol ID cannot get a Peppol document; the user is told so. OIOUBL uses GLN, `DK:CVR` or the VAT number with its `XX:VAT` scheme.
- **Identifiers.** A Peppol ID must use an EAS code from the Peppol code list (BR-CL-25) and pass every identifier check the pinned Peppol schematron makes fatal: CVR as 8 digits or DK + 8 (R042), GLN with a valid GS1 check digit (R040), Norwegian org. no. mod 11 (R041), Belgian enterprise no. mod 97 (R043), Swedish org. no. Luhn (R049), Australian ABN (R050), Danish P- and SE-numbers (R052, R053); the client form, the API and the generator all check it. A stored GLN with a wrong check digit is reported (`glnInvalid`) instead of being dropped.
- **Seller VAT number.** The seller's own VAT number must pass the national seller rules the pinned schematron makes fatal: Norway NO + a valid organisation number + MVA (NO-R-001; MVA is added when it was left out), Sweden SE + 12 digits (SE-R-001/002), otherwise `sellerVatIdInvalid`. Italian sellers need street, post code and city (IT-R-002 to 004, `sellerAddressMissing`). Greek sellers (myDATA MARK and invoice number, GR-R-001/004) and Icelandic sellers (kennitala and Icelandic account, IS-R-002/007) are refused with `sellerCountryUnsupported`, as the company details cannot carry those. The Norwegian "Foretaksregisteret" note (NO-R-002) is only a warning and is left out, as it applies to AS companies, not sole traders.
- **Buyer reference.** The client's reference goes to `BuyerReference` (Peppol) and `AccountingCustomerParty/Contact/ID` (OIOUBL), also when the client has no contact person, e-mail or phone. Without one, the invoice number is the reference.
- **Status and access.** Only issued invoices (`sent`, `paid`, `overdue`) get an e-invoice; drafts are refused (placeholder number, can still change) and a deleted draft answers 404. The route checks the per-member client access like `invoices.getById` (so do the PDF and send routes).
- **Countries** are matched from the free-text field via Intl, restricted to the ISO 3166 list Peppol uses ("Tyskland" would otherwise map to DD).

When something is missing, the route answers 422 with `{ issues }` and the UI explains each issue in the user's language.

## Validation (the spike's measurable result)

`scripts/einvoice/validate.sh` downloads pinned, sha256-checked copies of the official artefacts and runs them with Saxon HE:

| Artefact | Version | Source |
| --- | --- | --- |
| UBL 2.1 XSD | 2.1 (bundled in the OIOUBL package) | Erhvervsstyrelsen |
| CEN EN 16931 UBL schematron (compiled XSLT) | validation-1.3.17 | [ConnectingEurope/eInvoicing-EN16931](https://github.com/ConnectingEurope/eInvoicing-EN16931) |
| PEPPOL-EN16931-UBL schematron (incl. DK-R rules) | 3.0.22 | [OpenPEPPOL/peppol-bis-invoice-3](https://github.com/OpenPEPPOL/peppol-bis-invoice-3) |
| OIOUBL 2.1 schematron | 1.17.2 (2026-05-01) | [git.erst.dk openebusiness/common](https://git.erst.dk/openebusiness/common/-/tree/master/released/oioubl) |
| Saxon HE / xmlresolver / SchXslt | 12.9 / 5.3.3 / 1.10.1 | Maven Central |

Results on the sixteen fixtures in `src/lib/einvoice/__fixtures__/sources.ts` (time lines, klippekort line, 25 % VAT, reverse charge, export, seller without VAT, rounding and discount, credit note, public buyer with GLN, 0 % template rate, a four-decimal price with half an øre of VAT, a half-øre credit note, a public buyer with only a reference, and buyers with Norwegian, Swedish and Belgian check-digit IDs, and sellers in Norway and Sweden):

| | Before | After |
| --- | --- | --- |
| Peppol BIS 3 documents that pass XSD + CEN + PEPPOL | 0 (no XML existed) | 16 of 16, 0 errors |
| OIOUBL 2.1 documents that pass XSD + OIOUBL schematron | 0 | 16 of 16, 0 errors |

Both validators were also checked the other way: the official example invoices pass, and the same documents with a wrong VAT rate or 1.00 too much VAT are rejected (BR-S-08, F-LIB401). The schematron test keeps that negative case.

Run it locally (needs Java 17+, curl, unzip):

```bash
npm run einvoice:validate                         # the fixtures, both formats
scripts/einvoice/validate.sh peppol some-file.xml # any file
```

The artefacts are cached in `~/.cache/timetrack-einvoice-validators` (override with `EINVOICE_VALIDATORS_DIR`). Nothing of this ships in the app or the Docker image. Bump versions deliberately: newer rules can reject output that passed before.

## Billy, Dinero and e-conomic: no double sending

Billy, Dinero and e-conomic are registered digital bookkeeping systems. From 1 March 2027 they must enroll their customers in Nemhandel and offer e-invoice as the first sending option, so an invoice the user pushes there and books or sends from there may reach the client as an e-invoice from the bookkeeping system.

Rules:

1. **Today nothing is sent from TimeTrack/TimeWren.** The e-invoice is a download. Double delivery can only happen if the user passes the file on and also sends from the bookkeeping system. The e-invoice menu warns when the invoice has been exported (`billyInvoiceId`, `dineroInvoiceGuid` or `economicInvoiceNumber` is set).
2. **When an access point is added**, sending must be refused for an invoice that has been exported to a bookkeeping system, and an invoice sent through the access point must not be exported with "approve and send". One invoice has one sending channel. The export markers above are the guard; no new state is needed.
3. **VAT in the bookkeeping system is its own.** Billy, Dinero and e-conomic compute VAT from their own settings when an invoice is exported. A client set to reverse charge here must also be set up that way on the contact or product there; the export does not carry `vat_treatment`. Because the send review shows the PDF's 0 % total while Billy or Dinero would add VAT, sending by mail through Billy or Dinero is refused for an invoice with reverse charge or export (`invoices.providerZeroVat`); exporting it as a draft still works, so the user checks the VAT there before sending.
4. **Recommendation for Danish users with Billy/Dinero/e-conomic:** keep sending from the bookkeeping system. It owns the Nemhandel registration, the recipient check and the bookkeeping. The XML download is for users without such a system (most TimeWren users outside Denmark, freelancers who send from TimeTrack) and for public-sector portals.

## Peppol access points (for the sending decision)

Sending needs a certified access point, which processes invoice data, so it is a new data processor (DPA, sub-processor list). Nemhandel recipients are reached through the Peppol network; note that Nemhandel eDelivery has its own rules for access points (signing with a MitID certificate and OIOUBL support, per Digitaliseringsstyrelsen's Nemhandel eDelivery FAQ), so the chosen provider must confirm that it delivers to Danish Nemhandel recipients.

Researched 28 November 2026 from public pages; prices are not published by the API-first providers and must be quoted. Nothing below has been signed or tried with credentials.

| | Storecove | B2Brouter | Qvalia |
| --- | --- | --- | --- |
| Company | Netherlands, Peppol access point | Spain, Peppol access point | Sweden, Peppol access point |
| API | REST API for software vendors, sandbox trial | REST API ("e-invoicing API" for SaaS), ISO 27001 | Partner API, developer tools |
| Price | Per transaction, volume pricing; not published (a third-party listing says from EUR 495/month, unverified) | SME plans: free up to 24 documents a year, EUR 110 and EUR 300 a year unlimited; API pricing separate, not published | Usage-based enterprise pricing, not published |
| EU hosting / DPA | Not stated publicly; ask | Public DPA with a sub-processor list, all in the EU: Hetzner (Germany, hosting), Scaleway (France, contingency), AWS EMEA (Germany, France, Ireland; storage, e-mail), team.blue (Belgium, support); updated 12 November 2026 | Not stated publicly; ask |
| Fit | API-first; Zoho Books uses it for Peppol in Belgium | Cheapest entry for low volume; also covers tax reporting | Nordic, has a Danish site and Peppol country guide |

Sources: [e-invoice.app on Storecove](https://www.e-invoice.app/vendors/storecove), [Belgian efacture partner page](https://efacture.belgium.be/en/partner/storecove), [B2Brouter Peppol API](https://www.b2brouter.net/global/api-peppol), [B2Brouter pricing](https://www.b2brouter.net/global/pricing/), [B2Brouter DPA](https://docs.b2brouter.net/fr/trust-center/gdpr/dpa/), [Qvalia developer tools](https://qvalia.com/developer-tools/), [Qvalia enterprise pricing](https://qvalia.com/pricing/enterprise/).

**Recommendation:** do not pick a provider yet. Ship the download (this change), see whether users ask for sending, and then trial **Storecove** first (API-first, EU company, sandbox, per-document pricing fits a SaaS that sends on behalf of many small senders), with **B2Brouter** as the low-cost alternative (and the only one of the three with a public EU sub-processor list today, which counts in its favour if Storecove cannot document the same). Before signing: written confirmation of EU hosting (B2Brouter: already public), a DPA with sub-processors, delivery to Danish Nemhandel recipients, and a per-document price at our volume. Self-hosted TimeWren instances would need their own access point account, so sending must stay optional and configured per instance.

## Not in this change

- Sending (access point), receiving, and the Nemhandel recipient lookup.
- Nemhandel BIS 4 / Peppol BIS 4 (rules not final; 2028).
- PDF attachment inside the XML (`AdditionalDocumentReference`), order references, allowances/charges at document level, multiple VAT rates on one invoice (the app has one rate per invoice).
