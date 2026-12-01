"use client";

import { memo, useCallback, useEffect } from "react";
import {
  ActivityTypeSelect,
  useActivityPicker,
} from "@/components/activity-types/ActivityTypeSelect";
import { suggestActivity } from "@/lib/activity-types/allowed";
import {
  lastActivityFor,
  useActivityPreferencesStore,
} from "@/stores/activityPreferencesStore";
import { useTimerStore } from "@/stores/timerStore";

/** Forslagets nøgle: timer-sessionen (eller den stoppede timer) og projektet. */
export function timerSuggestionKey(
  sessionStartTime: number | null,
  projectId: string | null,
): string {
  return `${sessionStartTime ?? "idle"}:${projectId ?? ""}`;
}

/**
 * Skal timeren have et forslag nu? Én gang pr. session og projekt. Starter en
 * session på det projekt, der allerede fik et forslag før start, er valget
 * (også "ingen") taget og følger med ind i sessionen.
 */
export function needsTimerSuggestion(
  marker: string | null,
  sessionStartTime: number | null,
  projectId: string | null,
): boolean {
  const key = timerSuggestionKey(sessionStartTime, projectId);
  if (marker === key) return false;
  if (
    sessionStartTime !== null &&
    marker === timerSuggestionKey(null, projectId)
  )
    return false;
  return true;
}

/**
 * Forvælger timerens aktivitet (#1418): den sidst brugte på projektet, ellers
 * org'ens standard. Én gang pr. session og projekt, aldrig oven i et valg, og
 * ikke under "Fortsæt", hvor posten beholder sin egen aktivitet. Markøren er
 * persisteret og delt af alle timerens vælgere (topbjælken og widgetten kan
 * være monteret samtidig), så hverken en ekstra vælger eller en genindlæsning
 * overskriver brugerens eget valg, heller ikke "ingen".
 */
export function useTimerActivitySuggestion(enabled = true) {
  const picker = useActivityPicker(enabled);
  const projectId = useTimerStore((s) => s.projectId);
  const sessionStartTime = useTimerStore((s) => s.sessionStartTime);
  const continuingEntryId = useTimerStore((s) => s.continuingEntryId);
  const lastByProject = useActivityPreferencesStore((s) => s.lastByProject);

  useEffect(() => {
    if (!picker || continuingEntryId) return;
    const prefs = useActivityPreferencesStore.getState();
    const key = timerSuggestionKey(sessionStartTime, projectId);
    const needed = needsTimerSuggestion(
      prefs.timerSuggestedFor,
      sessionStartTime,
      projectId,
    );
    if (prefs.timerSuggestedFor !== key) prefs.markTimerSuggested(key);
    if (!needed) return;
    const store = useTimerStore.getState();
    // Brugerens eget valg (også "ingen") står
    if (store.activityTypeId || store.activityChosen) return;
    const suggested = suggestActivity({
      picker,
      projectId,
      lastUsed: lastActivityFor(lastByProject, projectId),
    });
    if (suggested) store.setActivityType(suggested, { chosen: false });
  }, [picker, projectId, sessionStartTime, continuingEntryId, lastByProject]);
}

/**
 * Aktivitetsvælger bundet til den kørende timer. Et skift opdaterer timerens
 * aktivitet med det samme, også mens den kører. Skjult under "Fortsæt" og når
 * org'en ingen aktivitetstyper har.
 */
function TimerActivitySelectInner({
  id,
  labelClassName,
  selectClassName,
  className,
}: {
  id: string;
  labelClassName?: string;
  selectClassName?: string;
  className?: string;
}) {
  useTimerActivitySuggestion();
  const projectId = useTimerStore((s) => s.projectId);
  const activityTypeId = useTimerStore((s) => s.activityTypeId);
  const continuingEntryId = useTimerStore((s) => s.continuingEntryId);
  const setActivityType = useTimerStore((s) => s.setActivityType);
  const clearInvalid = useCallback(
    () => setActivityType(null, { chosen: false }),
    [setActivityType],
  );

  if (continuingEntryId) return null;
  return (
    <ActivityTypeSelect
      id={id}
      projectId={projectId}
      value={activityTypeId ?? null}
      onChange={setActivityType}
      // Ryddet fordi projektet ikke tillader den: ikke brugerens valg
      onInvalid={clearInvalid}
      labelClassName={labelClassName}
      selectClassName={selectClassName}
      className={className}
    />
  );
}

/** Memoiseret: topbjælken tegnes hvert sekund, mens timeren kører. */
export const TimerActivitySelect = memo(TimerActivitySelectInner);
