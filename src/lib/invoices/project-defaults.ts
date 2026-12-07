/**
 * Projektets betalingsbetingelser og fakturatekst på en faktura.
 *
 * En kunde kan have projekter med forskellige vilkår, fx en mellemmand der
 * fakturerer flere slutkunder med hver sin betalingsfrist og reference. Når
 * alle poster på en faktura er fra ét projekt, bruges projektets
 * `paymentTermsDays` og `invoiceNote`. Blandes projekter (eller er der poster
 * uden projekt), gælder kundens betingelser som før.
 *
 * Forfaldsdato: eksplicit dueDate → projekt → kunde → skabelon → 14 dage.
 */

export interface ProjectInvoiceDefaults {
  paymentTermsDays: number | null;
  invoiceNote: string | null;
}

interface EntryWithProject {
  projectId: string | null;
  project?: {
    paymentTermsDays?: number | null;
    invoiceNote?: string | null;
  } | null;
}

/**
 * Projektets standarder, når alle poster er fra samme projekt; ellers null.
 */
export function singleProjectDefaults(
  entries: readonly EntryWithProject[],
): ProjectInvoiceDefaults | null {
  const first = entries[0];
  if (!first?.projectId || !first.project) return null;
  if (entries.some((e) => e.projectId !== first.projectId)) return null;
  const note = first.project.invoiceNote?.trim();
  return {
    paymentTermsDays: first.project.paymentTermsDays ?? null,
    invoiceNote: note ? note : null,
  };
}

/**
 * Dage til forfald før skabelon-fallbacket: projektets, ellers kundens.
 * null betyder "slå skabelonen op, ellers 14 dage".
 */
export function projectOrClientTerms(
  project: ProjectInvoiceDefaults | null,
  clientTermsDays: number | null | undefined,
): number | null {
  return project?.paymentTermsDays ?? clientTermsDays ?? null;
}

/** Fakturaens bemærkning: den indtastede, ellers projektets fakturatekst. */
export function invoiceNotesWithProjectDefault(
  notes: string | null | undefined,
  project: ProjectInvoiceDefaults | null,
): string | undefined {
  const typed = notes?.trim();
  if (typed) return notes ?? undefined;
  return project?.invoiceNote ?? undefined;
}
