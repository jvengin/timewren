/**
 * Aktivitetsvalg i klienten (#1418). Ren og klientsikker: ingen
 * server-imports. Samme regel som serveren (service.ts): et projekt med en
 * tilladt-liste tilbyder kun de typer, et projekt uden liste (eller tid uden
 * projekt) tilbyder alle aktive typer.
 */

export type PickerActivityType = {
  id: string;
  name: string;
  color: string;
  isDefault: boolean;
};

export type ActivityPicker = {
  types: PickerActivityType[];
  allowedByProject: Record<string, string[]>;
};

export function activitiesForProject(
  picker: ActivityPicker | undefined,
  projectId: string | null | undefined,
): PickerActivityType[] {
  if (!picker) return [];
  const allowed = projectId ? picker.allowedByProject[projectId] : undefined;
  if (!allowed || allowed.length === 0) return picker.types;
  const set = new Set(allowed);
  return picker.types.filter((t) => set.has(t.id));
}

export function isActivityAllowed(
  picker: ActivityPicker | undefined,
  projectId: string | null | undefined,
  activityTypeId: string | null | undefined,
): boolean {
  if (!activityTypeId) return true;
  return activitiesForProject(picker, projectId).some(
    (t) => t.id === activityTypeId,
  );
}

/**
 * Forvalgt aktivitet i en dialog: det der allerede er valgt (hvis det stadig
 * er tilladt), ellers den sidst brugte på projektet, ellers org'ens
 * standardtype. Ingen aktivitet er et gyldigt svar.
 */
export function suggestActivity(params: {
  picker: ActivityPicker | undefined;
  projectId: string | null | undefined;
  current?: string | null;
  lastUsed?: string | null;
}): string | null {
  const { picker, projectId, current, lastUsed } = params;
  const options = activitiesForProject(picker, projectId);
  if (options.length === 0) return null;
  for (const candidate of [current, lastUsed]) {
    if (candidate && options.some((t) => t.id === candidate)) return candidate;
  }
  return options.find((t) => t.isDefault)?.id ?? null;
}

/**
 * Skal postens egen aktivitet blive stående i redigeringsdialogen, selv om den
 * ikke kan vælges på projektet? På samme projekt altid (serveren godtager en
 * uændret aktivitet). Efter et projektskift kun, når typen er arkiveret
 * (serveren beholder den); en aktiv type, det nye projekt ikke tillader,
 * fjerner serveren, så dialogen rydder den synligt.
 */
export function keepsCurrentActivity(params: {
  picker: ActivityPicker | undefined;
  projectId: string | null | undefined;
  value: string | null;
  current: { id: string } | null;
  currentProjectId: string | null | undefined;
}): boolean {
  const { picker, projectId, value, current, currentProjectId } = params;
  if (!current || value !== current.id) return false;
  if (isActivityAllowed(picker, projectId, current.id)) return false;
  if ((projectId ?? null) === (currentProjectId ?? null)) return true;
  return !picker?.types.some((t) => t.id === current.id);
}

/**
 * Aktiviteten gem-dialogen efter et timer-stop starter på (#1418). Har brugeren
 * selv valgt på timeren, står valget, også "ingen", så længe projektet
 * tillader det. Ellers forvælges som i andre dialoger.
 */
export function initialTimerActivity(params: {
  picker: ActivityPicker | undefined;
  projectId: string | null | undefined;
  current: string | null;
  chosen: boolean;
  lastUsed?: string | null;
}): string | null {
  const { picker, projectId, current, chosen, lastUsed } = params;
  if (
    chosen &&
    (current === null || isActivityAllowed(picker, projectId, current))
  )
    return current;
  return suggestActivity({ picker, projectId, current, lastUsed });
}
