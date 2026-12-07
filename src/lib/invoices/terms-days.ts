/**
 * Fakturaens egne betalingsbetingelser i dage (forfald − fakturadato), så
 * eksporten til Billy/Dinero starter med dem i stedet for altid 14 dage.
 * Datoerne gemmes som UTC-midnat (#649); afrundes for en sikkerheds skyld.
 */
export function invoiceTermsDays(
  issueDate: Date | string | null | undefined,
  dueDate: Date | string | null | undefined,
): number | undefined {
  if (!issueDate || !dueDate) return undefined;
  const days = Math.round(
    (new Date(dueDate).getTime() - new Date(issueDate).getTime()) / 86_400_000,
  );
  return Number.isFinite(days) && days >= 0 && days <= 365 ? days : undefined;
}
