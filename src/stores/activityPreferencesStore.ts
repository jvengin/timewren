import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Nøgle for tid uden projekt (kun kunde eller intern tid). */
export const NO_PROJECT_KEY = "_none";

/**
 * Sidst brugte aktivitet pr. projekt (#1418), så "bogføring" står forvalgt
 * næste gang der registreres tid på samme projekt. Kun lokalt i browseren.
 */
interface ActivityPreferencesState {
  lastByProject: Record<string, string>;
  remember: (
    projectId: string | null | undefined,
    activityTypeId: string | null | undefined,
  ) => void;
  /**
   * Timer-sessionen (og projektet), der sidst fik en forvalgt aktivitet.
   * Persisteret, så et bevidst "ingen" på en kørende timer ikke overskrives
   * efter en genindlæsning.
   */
  timerSuggestedFor: string | null;
  markTimerSuggested: (key: string | null) => void;
}

export const useActivityPreferencesStore = create<ActivityPreferencesState>()(
  persist(
    (set) => ({
      lastByProject: {},
      timerSuggestedFor: null,
      markTimerSuggested: (key) => set({ timerSuggestedFor: key }),
      remember: (projectId, activityTypeId) => {
        const key = projectId || NO_PROJECT_KEY;
        set((state) => {
          const next = { ...state.lastByProject };
          if (activityTypeId) next[key] = activityTypeId;
          else delete next[key];
          return { lastByProject: next };
        });
      },
    }),
    { name: "activity-preferences" },
  ),
);

export function lastActivityFor(
  lastByProject: Record<string, string>,
  projectId: string | null | undefined,
): string | null {
  return lastByProject[projectId || NO_PROJECT_KEY] ?? null;
}
