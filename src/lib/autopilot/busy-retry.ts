/**
 * En autoføring svarer `busy`, når en anden kørsel for brugeren holder
 * låsen (anden fane, anden dato, aftenkørslen). Så er intet ført, og
 * kørslen skal prøves igen, ikke tælles som udført (#1355).
 *
 * Giver ventetiden før forsøg nr. `attempt` (1, 2, …), eller null, når der
 * ikke skal prøves mere.
 */
export const BUSY_RETRY_DELAYS_MS = [3_000, 10_000, 30_000] as const;

export function busyRetryDelay(attempt: number): number | null {
  return BUSY_RETRY_DELAYS_MS[attempt - 1] ?? null;
}
