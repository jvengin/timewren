"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ActivityPicker,
  activitiesForProject,
  isActivityAllowed,
  keepsCurrentActivity,
  suggestActivity,
} from "@/lib/activity-types/allowed";
import { trpc } from "@/providers/trpc-provider";
import {
  lastActivityFor,
  useActivityPreferencesStore,
} from "@/stores/activityPreferencesStore";

const DEFAULT_SELECT_CLASS =
  "w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-white focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500";
const DEFAULT_LABEL_CLASS =
  "block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1";

/**
 * Org'ens aktive aktivitetstyper og projekternes tilladt-lister (#1418).
 * Ændres sjældent, så svaret holdes i fem minutter.
 */
export function useActivityPicker(enabled = true): ActivityPicker | undefined {
  const { data } = trpc.activityTypes.picker.useQuery(undefined, {
    enabled,
    staleTime: 5 * 60 * 1000,
  });
  return data;
}

/**
 * Aktivitetsvalget i en ny-post-formular: forvælger den sidst brugte
 * aktivitet på projektet (ellers org'ens standard), én gang pr. projekt, så
 * brugerens eget valg ikke overskrives. `remember` gemmes efter oprettelsen.
 */
export function useActivityChoice(
  projectId: string | null | undefined,
  enabled = true,
) {
  const picker = useActivityPicker(enabled);
  const lastByProject = useActivityPreferencesStore((s) => s.lastByProject);
  const [activityTypeId, setActivityTypeId] = useState<string | null>(null);
  const decidedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      decidedForRef.current = null;
      return;
    }
    if (!picker) return;
    const key = projectId ?? "";
    if (decidedForRef.current === key) return;
    decidedForRef.current = key;
    setActivityTypeId(
      suggestActivity({
        picker,
        projectId,
        lastUsed: lastActivityFor(lastByProject, projectId),
      }),
    );
  }, [enabled, picker, projectId, lastByProject]);

  const remember = useCallback(
    (savedProjectId: string | null | undefined, id: string | null) => {
      useActivityPreferencesStore.getState().remember(savedProjectId, id);
    },
    [],
  );

  /** Efter nulstilling af formularen: forvælg forfra ved næste projekt. */
  const reset = useCallback(() => {
    decidedForRef.current = null;
    setActivityTypeId(null);
  }, []);

  return { activityTypeId, setActivityTypeId, remember, reset };
}

interface ActivityTypeSelectProps {
  id: string;
  projectId: string | null | undefined;
  value: string | null;
  onChange: (activityTypeId: string | null) => void;
  /** Kaldt når en aktivitet ryddes, fordi projektet ikke tillader den (standard: onChange(null)) */
  onInvalid?: () => void;
  /** Hent først, når dialogen er åben */
  enabled?: boolean;
  disabled?: boolean;
  labelClassName?: string;
  selectClassName?: string;
  /**
   * Postens nuværende aktivitet (redigering). Er den arkiveret eller ikke
   * længere tilladt, vises den stadig som valgt og ryddes ikke af sig selv.
   */
  current?: { id: string; name: string } | null;
  /** Projektet posten står på nu; skiftes det, gælder projektets regler. */
  currentProjectId?: string | null;
  /** Klasse på rodelementet (fx margin); intet tegnes uden typer */
  className?: string;
}

/**
 * Valgfri aktivitet på en tidspost. Vises kun, når org'en har aktivitetstyper,
 * og tilbyder kun dem, projektet tillader. Står der en aktivitet, projektet
 * ikke tillader (fx efter projektskift), ryddes den.
 */
export function ActivityTypeSelect({
  id,
  projectId,
  value,
  onChange,
  onInvalid,
  enabled = true,
  disabled = false,
  labelClassName = DEFAULT_LABEL_CLASS,
  selectClassName = DEFAULT_SELECT_CLASS,
  current = null,
  currentProjectId = null,
  className,
}: ActivityTypeSelectProps) {
  const t = useTranslations("activityTypes");
  const picker = useActivityPicker(enabled);
  const options = activitiesForProject(picker, projectId);
  const keepCurrent = keepsCurrentActivity({
    picker,
    projectId,
    value,
    current,
    currentProjectId,
  });

  useEffect(() => {
    if (keepCurrent) return;
    if (picker && value && !isActivityAllowed(picker, projectId, value)) {
      if (onInvalid) onInvalid();
      else onChange(null);
    }
  }, [picker, projectId, value, onChange, onInvalid, keepCurrent]);

  if (!picker || (options.length === 0 && !keepCurrent)) return null;

  return (
    <div className={className}>
      <label htmlFor={id} className={labelClassName}>
        {t("label")}
      </label>
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
        className={selectClassName}
      >
        <option value="">{t("none")}</option>
        {keepCurrent && current && (
          <option value={current.id}>{current.name}</option>
        )}
        {options.map((type) => (
          <option key={type.id} value={type.id}>
            {type.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Lille mærke med aktivitetens farve og navn (tidslister). */
export function ActivityBadge({
  name,
  color,
  className = "",
}: {
  name: string;
  color: string | null | undefined;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 text-xs text-gray-700 dark:border-gray-700 dark:text-gray-300 ${className}`}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: color ?? "#6b7280" }}
      />
      <span className="truncate">{name}</span>
    </span>
  );
}
