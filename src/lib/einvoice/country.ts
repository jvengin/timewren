/**
 * The client's and the company's country field is free text ("Danmark",
 * "Germany", "Deutschland", "DE"). E-invoices need the ISO 3166-1 alpha-2
 * code, so the name is matched in the app's languages via Intl.
 *
 * Client-safe: no DB imports.
 */

const LOCALES = [
  "da",
  "en",
  "de",
  "es",
  "fr",
  "it",
  "nl",
  "sv",
  "nb",
  "fi",
  "pl",
  "pt",
  "cs",
];

/**
 * ISO 3166-1 alpha-2, as the Peppol code list (BR-CL-14) has it. Only these
 * are matched: Intl also names withdrawn codes, and Danish "Tyskland" would
 * otherwise resolve to DD (East Germany).
 */
const ISO_3166 = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI " +
  "BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN " +
  "CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK " +
  "FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM " +
  "HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN " +
  "KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK " +
  "ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP " +
  "NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF " +
  "TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI " +
  "VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

/** Names users write that Intl does not give. */
const ALIASES: Record<string, string> = {
  holland: "NL",
  "the netherlands": "NL",
  "czech republic": "CZ",
  "republic of ireland": "IE",
  uk: "GB",
  england: "GB",
  usa: "US",
  "united states of america": "US",
  el: "GR",
};

function fold(value: string): string {
  return value.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

let byName: Map<string, string> | null = null;

function names(): Map<string, string> {
  if (byName) return byName;
  const map = new Map<string, string>(Object.entries(ALIASES));
  const displays: Intl.DisplayNames[] = [];
  for (const locale of LOCALES) {
    try {
      displays.push(
        new Intl.DisplayNames([locale], { type: "region", fallback: "none" }),
      );
    } catch {
      // The runtime lacks this locale; the others still cover the names.
    }
  }
  for (const code of ISO_3166) {
    const lower = code.toLowerCase();
    if (!map.has(lower)) map.set(lower, code);
    for (const display of displays) {
      let name: string | undefined;
      try {
        name = display.of(code);
      } catch {
        name = undefined;
      }
      if (!name || name === code) continue;
      const key = fold(name);
      if (!map.has(key)) map.set(key, code);
    }
  }
  byName = map;
  return map;
}

/** ISO 3166-1 alpha-2 for a country name or code; null when unknown or empty. */
export function countryToIso(
  country: string | null | undefined,
): string | null {
  const key = fold(country ?? "");
  if (key === "") return null;
  return names().get(key) ?? null;
}
