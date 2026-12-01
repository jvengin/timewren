/**
 * What a supporter may see in admin output (#1374).
 *
 * Supporters do not get users' email addresses (`getUserEmail` and the
 * profile tab are admin-only), the users' own customers' addresses in the
 * mail log, or login IP addresses (`getUserSecurityInfo` is admin-only).
 * Procedures that supporters can call and that touch the same data run
 * their output through the helpers here, so the data does not leak through
 * a side door: the mail log, the ⌘K search and the user timeline.
 *
 * Admins always get the full value.
 */

export type StaffRole = string | null | undefined;

export function seesAdminOnlyData(role: StaffRole): boolean {
  return role === "admin";
}

/** `kunde@firma.dk` → `…@firma.dk`: the domain without the person. */
export function maskEmail(address: string | null): string | null {
  if (!address) return address;
  const at = address.lastIndexOf("@");
  return at === -1 ? "…" : `…${address.slice(at)}`;
}

const EMAIL_IN_TEXT = /[^\s@<>"',;:()[\]]+@([^\s@<>"',;:()[\]]+)/g;

function maskEmailsInText(text: string): string {
  return text.replace(EMAIL_IN_TEXT, (_m, domain: string) => `…@${domain}`);
}

/** Keys that hold contact data or network identifiers in audit details. */
const EMAIL_KEY = /email|recipient/i;
const DROPPED_KEY =
  /^(ip|ipAddress|ip_address|phone|phoneNumber|phone_number)$/i;
const MAX_DEPTH = 6;

/**
 * Audit details as a supporter may see them: email-like keys and any email
 * address inside a string are masked to the domain, IP and phone keys are
 * removed. Structure and other values stay, so the timeline still reads.
 */
export function redactAuditDetails(details: unknown, depth = 0): unknown {
  if (details == null) return details;
  if (typeof details === "string") return maskEmailsInText(details);
  if (typeof details !== "object") return details;
  if (depth >= MAX_DEPTH) return null;
  if (Array.isArray(details)) {
    return details.map((item) => redactAuditDetails(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (DROPPED_KEY.test(key)) continue;
    if (EMAIL_KEY.test(key) && typeof value === "string") {
      out[key] = value.includes("@") ? maskEmail(value) : "…";
      continue;
    }
    out[key] = redactAuditDetails(value, depth + 1);
  }
  return out;
}

/**
 * `admin.search.global`, user hits: name first, the email masked. The name
 * is free text, often the address itself, so addresses in it are masked too.
 */
export function searchUserTitles(
  user: { name: string | null; email: string; role: string | null },
  role: StaffRole,
): { title: string; subtitle: string } {
  const email = seesAdminOnlyData(role)
    ? user.email
    : (maskEmail(user.email) ?? "…");
  const name = nameForRole(user.name, role);
  const roleSuffix = user.role && user.role !== "user" ? ` · ${user.role}` : "";
  return { title: name || email, subtitle: `${email}${roleSuffix}` };
}

/**
 * Free text a user typed (organization and device names, ticket subjects):
 * email addresses in it are masked to the domain for supporters.
 */
export function textForRole(
  text: string | null,
  role: StaffRole,
): string | null {
  return text && !seesAdminOnlyData(role) ? maskEmailsInText(text) : text;
}

/** A user's name (free text, often the address itself), addresses masked. */
export function nameForRole(
  name: string | null,
  role: StaffRole,
): string | null {
  return textForRole(name, role);
}

/** `admin.getUserTimeline` admin-action events and `admin.getActivityLog`. */
export function auditDetailsForRole(
  details: unknown,
  role: StaffRole,
): unknown {
  return seesAdminOnlyData(role) ? details : redactAuditDetails(details);
}

/** Login and audit IP addresses: admins only (`getUserSecurityInfo`). */
export function ipForRole(
  ipAddress: string | null,
  role: StaffRole,
): string | null {
  return seesAdminOnlyData(role) ? ipAddress : null;
}
