/**
 * The reason an admin gives for impersonating a user (#1375). The admin UI
 * sends it as a header on Better Auth's impersonate-user call; the auth hook
 * rejects the call without one and stores it in the audit row. Client-safe:
 * no server imports here.
 */
export const IMPERSONATION_REASON_HEADER = "x-impersonation-reason";
export const IMPERSONATION_REASON_MIN = 3;
export const IMPERSONATION_REASON_MAX = 500;

/** URI-encoded so æøå survive an HTTP header. */
export function encodeImpersonationReason(reason: string): string {
  return encodeURIComponent(reason.trim());
}

export function readImpersonationReason(
  headers: Headers | null | undefined,
): string | null {
  const raw = headers?.get(IMPERSONATION_REASON_HEADER);
  if (!raw) return null;
  let reason: string;
  try {
    reason = decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
  if (
    reason.length < IMPERSONATION_REASON_MIN ||
    reason.length > IMPERSONATION_REASON_MAX
  ) {
    return null;
  }
  return reason;
}
