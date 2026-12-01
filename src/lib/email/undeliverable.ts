import { isSyntheticEmail } from "@/lib/synthetic-users";

/**
 * Addresses no mail may go to: the domains reserved for testing (RFC 2606),
 * the made-up `.demo` domain of the demo data, the shared demo account and
 * the synthetic monitoring accounts. Deliberately narrower than
 * `isTestAccountEmail` (src/lib/test-accounts.ts), so a real person whose
 * address merely starts with "test" still gets mail, also on self-hosted
 * instances.
 */
const UNDELIVERABLE =
  /(@example\.(com|org|net)$|@([^@]*\.)?(invalid|demo|example|test|localhost)$|^demo@timetrack\.dk$)/i;

/** Strips a display name: `Navn <a@b.dk>` → `a@b.dk`. */
function bareAddress(address: string): string {
  const match = address.match(/<([^>]+)>\s*$/);
  return (match ? match[1] : address).trim();
}

export function isUndeliverableAddress(address: string): boolean {
  const bare = bareAddress(address);
  return UNDELIVERABLE.test(bare) || isSyntheticEmail(bare);
}
