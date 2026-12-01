/**
 * En Chrome-udvidelses id følger af dens offentlige nøgle: de første 16 byte
 * af SHA-256 over nøglens DER-form (manifestets `key`, base64), hvor hver
 * halve byte skrives som et bogstav a-p.
 *
 * Bruges til to ting:
 * - TimeTrack Ny fane (companion-newtab/) har en `key` i sit manifest, så dens
 *   id er det samme, når den indlæses uden for butikken, og TimeTrack-
 *   udvidelsens manifest kan nævne den i `web_accessible_resources`.
 * - Browsertesten (verify-newtab.mjs) giver en kopi af TimeTrack-udvidelsen en
 *   prøvenøgle, så de to udvidelser kender hinandens id i testen.
 *
 * https://developer.chrome.com/docs/extensions/reference/manifest/key
 */
import { createHash } from "node:crypto";

export function extensionIdFromKey(base64Key) {
  const digest = createHash("sha256")
    .update(Buffer.from(base64Key, "base64"))
    .digest()
    .subarray(0, 16);
  return [...digest]
    .map(
      (byte) =>
        String.fromCharCode(97 + (byte >> 4)) +
        String.fromCharCode(97 + (byte & 15)),
    )
    .join("");
}
