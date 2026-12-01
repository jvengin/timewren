/**
 * Deterministisk idempotensnøgle (clientEntryId) pr. forslag (#1355): et
 * gentaget forsøg, fra skuffen eller fra aftenkørslen, giver samme post.
 * Bruger Web Crypto, så den virker i både browser og Node.
 *
 * clientEntryId er globalt unik i indekset, og forslagsnøgler som
 * `browser:<domæne>:<start>` kan være ens for to brugere. Derfor indgår
 * bruger-id'et, så to brugere aldrig får samme nøgle.
 */
export async function clientEntryIdFor(
  userId: string,
  key: string,
): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`autopilot:${userId}:${key}`),
    ),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80; // version 8 (navnebaseret, RFC 9562)
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
