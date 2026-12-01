/**
 * SSRF Protection Utility
 *
 * Validates URLs and hostnames to prevent Server-Side Request Forgery attacks.
 * Blocks connections to internal/private networks and cloud metadata endpoints.
 *
 * Note: DNS resolution check mitigates DNS rebinding attacks but a TOCTOU
 * window still exists. For full protection, a custom HTTP agent with
 * connect-time IP validation would be needed; `pinned-fetch.ts` does that
 * for AI endpoints.
 */

import dns from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
]);

/**
 * Check if an IP address is in a private/reserved range
 */
function isPrivateIP(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return false;

  const [a, b] = parts;

  return (
    a === 0 || // 0.0.0.0/8 (current network)
    a === 10 || // 10.0.0.0/8 (private)
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (CGNAT)
    a === 127 || // 127.0.0.0/8 (loopback)
    (a === 169 && b === 254) || // 169.254.0.0/16 (link-local / cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 (private)
    (a === 192 && b === 168) || // 192.168.0.0/16 (private)
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 (benchmark)
    a >= 224 // 224.0.0.0/4 multicast, 240.0.0.0/4 reserveret, broadcast
  );
}

/**
 * Check if an IPv6 address is private/loopback
 */
function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
  // Kun IPv6-literaler; et værtsnavn som "fdm.dk" er ikke en adresse
  const h = expandIPv6(normalized);
  if (!h) return false;

  // IPv4 gemt i de sidste 32 bit (fx "7f00:1" = 127.0.0.1)
  const tail = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
  const zeros = (from: number, to: number) =>
    h.slice(from, to).every((g) => g === 0);

  // ::/96 (inkl. :: og ::1, IPv4-kompatibel ::a.b.c.d) og ::ffff:0:0/96
  // (IPv4-mapped, dotted eller hex): vurdér den indlejrede IPv4
  if (zeros(0, 6) || (zeros(0, 5) && h[5] === 0xffff)) {
    return isPrivateIP(tail);
  }
  // NAT64 64:ff9b::/96: en NAT64-gateway oversætter til den indlejrede IPv4
  if (h[0] === 0x64 && h[1] === 0xff9b && zeros(2, 6)) {
    return isPrivateIP(tail);
  }
  // Lokal NAT64 64:ff9b:1::/48 (RFC 8215): altid intern
  if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 1) return true;
  // 6to4 2002::/16: IPv4-adressen ligger i gruppe 2 og 3
  if (h[0] === 0x2002) {
    return isPrivateIP(
      `${h[1] >> 8}.${h[1] & 0xff}.${h[2] >> 8}.${h[2] & 0xff}`,
    );
  }

  return (
    (h[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (h[0] & 0xffc0) === 0xfec0 || // site-local (udfaset) fec0::/10
    (h[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (h[0] & 0xff00) === 0xff00 // multicast ff00::/8
  );
}

/** En IPv6-adresse som 8 grupper à 16 bit, eller null, hvis den er ugyldig */
function expandIPv6(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let s = ip.split("%")[0];
  // Indlejret dotted IPv4 til sidst (fx ::ffff:127.0.0.1)
  const dotted = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    s = `${s.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.includes("::") ? s.split("::") : [s, null];
  const parse = (part: string) =>
    part ? part.split(":").map((g) => parseInt(g, 16)) : [];
  const left = parse(head);
  const right = tail === null ? [] : parse(tail);
  const fill = 8 - left.length - right.length;
  if (tail === null ? left.length !== 8 : fill < 0) return null;
  const groups = [...left, ...new Array(fill).fill(0), ...right];
  return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

/**
 * Er en resolvet adresse intern (privat, loopback, link-local, metadata)?
 * Bruges af `pinnedFetch` ved selve forbindelsen.
 */
export function isBlockedAddress(address: string, family?: number): boolean {
  const kind = family ?? isIP(address);
  if (kind === 4) return isPrivateIP(address);
  if (kind === 6) return isPrivateIPv6(address);
  return true;
}

/**
 * Resolve hostname and check if it points to a private IP.
 * Returns an error message if private, or null if safe.
 */
async function checkResolvedIP(
  hostname: string,
  rejectOnDnsFailure = false,
): Promise<string | null> {
  // IP-literaler (også IPv6 i klammer) er allerede vurderet direkte af
  // kalderen; der er intet navn at slå op.
  if (isIP(hostname.replace(/^\[|\]$/g, ""))) return null;

  try {
    // Resolve all addresses (both IPv4 and IPv6)
    const results = await dns.lookup(hostname, { all: true });

    for (const result of results) {
      if (result.family === 4 && isPrivateIP(result.address)) {
        return "URL resolver til en intern adresse";
      }
      if (result.family === 6 && isPrivateIPv6(result.address)) {
        return "URL resolver til en intern adresse";
      }
    }
  } catch {
    // DNS-opslaget fejlede. Kaldere der selv sender requesten straks efter
    // (webhook-levering, #1111) afviser (fail closed), så et senere rebound
    // navn ikke slipper igennem. Øvrige kaldere (fx validering ved gem)
    // lader som før fejlen håndtere nedstrøms.
    return rejectOnDnsFailure ? "URL kunne ikke resolves" : null;
  }

  return null;
}

/**
 * Validate a URL to ensure it doesn't point to internal/private services.
 * Performs both hostname check and DNS resolution check.
 * Returns an error message if the URL is blocked, or null if it's safe.
 */
export async function validateUrlForSSRF(
  urlString: string,
  options: { rejectOnDnsFailure?: boolean } = {},
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return "Ugyldig URL";
  }

  // Must be HTTPS
  if (parsed.protocol !== "https:") {
    return "URL skal bruge HTTPS";
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block known internal hostnames
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return "URL peger på en intern adresse";
  }

  // Block IP addresses in private ranges
  if (isPrivateIP(hostname)) {
    return "URL peger på en intern adresse";
  }

  // Block IPv6 loopback
  if (isPrivateIPv6(hostname)) {
    return "URL peger på en intern adresse";
  }

  // Resolve DNS and check resolved IP against private ranges
  const dnsError = await checkResolvedIP(
    hostname,
    options.rejectOnDnsFailure ?? false,
  );
  if (dnsError) {
    return dnsError;
  }

  return null;
}

/**
 * Validate a hostname (without protocol) to ensure it doesn't point to internal services.
 * Used for IMAP/SMTP server validation. Performs DNS resolution check.
 * Returns an error message if the hostname is blocked, or null if it's safe.
 */
export async function validateHostnameForSSRF(
  hostname: string,
): Promise<string | null> {
  const normalized = hostname.toLowerCase().trim();

  // Block known internal hostnames
  if (BLOCKED_HOSTNAMES.has(normalized)) {
    return "Hostname peger på en intern adresse";
  }

  // Block IP addresses in private ranges
  if (isPrivateIP(normalized)) {
    return "Hostname peger på en intern adresse";
  }

  // Block IPv6 loopback
  if (isPrivateIPv6(normalized)) {
    return "Hostname peger på en intern adresse";
  }

  // Resolve DNS and check resolved IP
  const dnsError = await checkResolvedIP(normalized);
  if (dnsError) {
    return dnsError;
  }

  return null;
}
