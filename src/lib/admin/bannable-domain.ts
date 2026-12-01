import { isFreeEmailDomain } from "@/lib/enterprise/sso/domains";

/**
 * Domains a domain ban must never cover. A ban is written to the table
 * Better Auth's signup hook reads, so banning a free mail provider would stop
 * every new sign-up from it (one spammer on gmail.com must not close gmail),
 * and banning the product's own domains could lock out staff.
 */
const OWN_DOMAINS = new Set([
  "timetrack.dk",
  "timewren.com",
  "timewren.dk",
  "mahoje.dk",
  "mahope.dk",
]);

export type UnbannableReason = "free_email" | "own_domain";

export function unbannableDomainReason(
  domain: string,
): UnbannableReason | null {
  const d = domain.trim().toLowerCase();
  if (isFreeEmailDomain(d)) return "free_email";
  if (OWN_DOMAINS.has(d)) return "own_domain";
  return null;
}

export function unbannableDomainMessage(
  domain: string,
  reason: UnbannableReason,
): string {
  return reason === "free_email"
    ? `"${domain}" er en gratis mailudbyder og kan ikke spærres. Spær brugeren i stedet.`
    : `"${domain}" er vores eget domæne og kan ikke spærres.`;
}
