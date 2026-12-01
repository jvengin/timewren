/**
 * Credential columns on the users table. The admin data export
 * (admin.exportUserData, available to supporters) must never return them: they
 * are the user's keys to Billy, Dinero, e-conomic, TimeOps and their own AI
 * provider, encrypted at rest but decryptable by the app. The export says
 * whether each one is set instead.
 */
export const USER_SECRET_COLUMNS = [
  "billyApiKey",
  "dineroApiKey",
  "dineroRefreshToken",
  "economicAppSecretToken",
  "economicAgreementGrantToken",
  "timeopsApiKey",
  "aiApiKey",
] as const;

type SecretColumn = (typeof USER_SECRET_COLUMNS)[number];

export function redactUserSecrets<
  T extends Partial<Record<SecretColumn, unknown>>,
>(
  user: T,
): Omit<T, SecretColumn> & {
  credentialsConfigured: Record<SecretColumn, boolean>;
} {
  const rest: Record<string, unknown> = { ...user };
  const credentialsConfigured = {} as Record<SecretColumn, boolean>;
  for (const column of USER_SECRET_COLUMNS) {
    credentialsConfigured[column] = Boolean(user[column]);
    delete rest[column];
  }
  return { ...(rest as Omit<T, SecretColumn>), credentialsConfigured };
}
