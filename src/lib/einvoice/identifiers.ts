/**
 * Peppol participant identifiers (#1359): an ISO 6523 scheme (EAS code,
 * four digits) and the identifier, written "0184:12345678" or with the
 * "iso6523-actorid-upis::" prefix the Peppol directory shows.
 *
 * Client-safe: no DB imports.
 */

export interface PeppolId {
  scheme: string;
  id: string;
}

/**
 * The EAS codes Peppol BIS Billing 3.0 accepts (code list in
 * PEPPOL-EN16931-UBL.sch 3.0.22, rule PEPPOL-EN16931-CL008). Any other code
 * is rejected by the receiving side (BR-CL-25), so it is rejected here too.
 * Update together with the pinned schematron in scripts/einvoice/validate.sh.
 */
export const EAS_CODES: ReadonlySet<string> = new Set(
  (
    "0002 0007 0009 0060 0088 0096 0097 0106 0130 0135 0142 0151 0158 0183 " +
    "0184 0188 0190 0191 0192 0195 0196 0198 0199 0200 0201 0204 0208 0209 " +
    "0210 0211 0216 0218 0221 0225 0230 0235 0240 0242 0244 0245 0246 0248 " +
    "9910 9913 9914 9915 9918 9919 9920 9922 9923 9924 9925 9926 9927 9928 " +
    "9929 9930 9931 9932 9933 9934 9935 9936 9937 9938 9939 9940 9941 9942 " +
    "9943 9944 9945 9946 9947 9948 9949 9950 9951 9952 9953 9957 9959"
  ).split(" "),
);

/** GS1 check digit (PEPPOL-COMMON-R040): GLN/EAN location numbers. */
export function isValidGln(value: string): boolean {
  if (!/^\d{13}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(value[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10 === Number(value[12]);
}

const digitsOf = (value: string) => [...value].map(Number);

/**
 * Norwegian organisation number (PEPPOL-COMMON-R041, u:mod11): weights
 * 2..7 repeating from the rightmost data digit, check digit
 * (11 - sum mod 11) mod 11. A remainder giving 10 is never valid.
 */
export function isValidNorwegianOrgNumber(value: string): boolean {
  if (!/^\d{9}$/.test(value) || Number(value) === 0) return false;
  const d = digitsOf(value);
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += d[7 - i] * ((i % 6) + 2);
  return (11 - (sum % 11)) % 11 === d[8];
}

/** Swedish organisation number (PEPPOL-COMMON-R049): Luhn, ten digits. */
export function isValidSwedishOrgNumber(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  const d = digitsOf(value);
  let sum = 0;
  for (let pos = 1; pos <= 9; pos++) {
    const n = d[9 - pos];
    sum += pos % 2 === 1 ? ((n * 2) % 10) + Math.floor((n * 2) / 10) : n;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}

/** Belgian enterprise number (PEPPOL-COMMON-R043): 97 - (first 8 mod 97). */
export function isValidBelgianEnterpriseNumber(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  return 97 - (Number(value.slice(0, 8)) % 97) === Number(value.slice(8));
}

/** Australian Business Number (PEPPOL-COMMON-R050): weighted sum mod 89. */
export function isValidAbn(value: string): boolean {
  if (!/^\d{11}$/.test(value)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const d = digitsOf(value);
  d[0] -= 1;
  return d.reduce((sum, n, i) => sum + n * weights[i], 0) % 89 === 0;
}

/**
 * Every identifier check the pinned Peppol schematron makes fatal
 * (PEPPOL-COMMON-R040 to R053), plus the shapes it warns about (R054,
 * R055). An ID that fails one gives XML the receiving side rejects, so
 * it is refused here. Update together with the schematron pin.
 */
const SHAPES: Record<string, (id: string) => boolean> = {
  "0184": (id) => /^(DK)?\d{8}$/.test(id), // DK CVR, 8 digits or DK + 8 (R042)
  "0198": (id) => /^DK\d{8}$/.test(id), // DK SE / VAT number (R053)
  "0088": isValidGln, // GLN / EAN (R040)
  "0096": (id) => /^\d{10}$/.test(id), // DK P-number (R052)
  "0192": isValidNorwegianOrgNumber, // NO org.nr. (R041)
  "0007": isValidSwedishOrgNumber, // SE org.nr. (R049)
  "0208": isValidBelgianEnterpriseNumber, // BE enterprise no. (R043)
  "0151": isValidAbn, // AU ABN (R050)
  "0106": (id) => /^\d{8}$/.test(id), // NL KvK (R054)
  "0190": (id) => /^\d{20}$/.test(id), // NL OIN (R055)
};

export function parsePeppolId(value: string): PeppolId | null {
  const raw = value.trim().replace(/^iso6523-actorid-upis::/i, "");
  const match = /^(\d{4})\s*:\s*(\S{1,50})$/.exec(raw);
  if (!match) return null;
  const scheme = match[1];
  if (!EAS_CODES.has(scheme)) return null;
  const id =
    scheme === "0198" || scheme === "0184" ? match[2].toUpperCase() : match[2];
  const shape = SHAPES[scheme];
  if (shape && !shape(id)) return null;
  return { scheme, id };
}

/** The canonical way we store an identifier ("0184:12345678"). */
export function formatPeppolId(id: PeppolId): string {
  return `${id.scheme}:${id.id}`;
}
