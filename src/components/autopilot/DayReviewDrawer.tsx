"use client";

/**
 * Dagsgennemgang (#1355): dagens forslag fra kalender (og aktivitet) med
 * kilde, sikkerhed og begrundelse. Hvert forslag kan accepteres, rettes
 * eller afvises. Med en tærskel fører serveren sikre forslag automatisk,
 * når gennemgangen åbnes og hver aften (standard: fra).
 */
import {
  CalendarDays,
  Check,
  Globe,
  Loader2,
  Monitor,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { ProjectSelect } from "@/components/ui/ProjectSelect";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { toIntlLocale } from "@/i18n/format-locale";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import {
  type BrowserVisit,
  browserActivityForDay,
  parseBrowserHistory,
} from "@/lib/autopilot/browser-history";
import { busyRetryDelay } from "@/lib/autopilot/busy-retry";
import { clientEntryIdFor } from "@/lib/autopilot/entry-id";
import { autoApplicable, type DaySuggestion } from "@/lib/autopilot/score";
import { toLocalDateStr } from "@/lib/format";
import { toastError } from "@/lib/trpc/error-toast";
import { trpc } from "@/providers/trpc-provider";

type Source = "calendar" | "browser" | "desktop";

interface Suggestion {
  key: string;
  source: Source;
  start: Date;
  end: Date;
  hours: number;
  description: string;
  projectId: string | null;
  clientId: string | null;
  confidence: number;
  reason: { code: string; params?: Record<string, string | number> };
  needsReview?: boolean;
}

interface Draft {
  description: string;
  projectId: string | null;
}

const SOURCE_ICON: Record<Source, typeof CalendarDays> = {
  calendar: CalendarDays,
  browser: Globe,
  desktop: Monitor,
};

function confidenceTone(c: number) {
  if (c >= 80)
    return "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300";
  if (c >= 60)
    return "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300";
  return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";
}

export function DayReviewDrawer({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("autopilot");
  const locale = toIntlLocale(useLocale());
  const utils = trpc.useUtils();
  const [date, setDate] = useState(() => toLocalDateStr(new Date()));
  const [useAI, setUseAI] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  // Autoføringen kører i den aktive organisation (ctx.orgId)
  const { data: activeOrg } = useActiveOrganization();
  const { data: session } = useSession();
  const orgKey = activeOrg?.id ?? "none";
  const autoRan = useRef(new Set<string>());
  // Genforsøg, når autoføringen svarer busy (busyRetryDelay)
  const busyAttempts = useRef(new Map<string, number>());
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const dialogRef = useRef<HTMLElement>(null);
  useFocusTrap(dialogRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  // Prototype: fanehistorik fra en fil, brugeren selv vælger. Den bliver i
  // browserens hukommelse; kun blokkene for dagen sendes med forespørgslen.
  const [history, setHistory] = useState<{
    file: string;
    visits: BrowserVisit[];
  } | null>(null);
  const activity = useMemo(
    () => (history ? browserActivityForDay(history.visits, date) : []),
    [history, date],
  );

  async function loadHistory(file: File | undefined) {
    if (!file) return;
    try {
      const visits = parseBrowserHistory(JSON.parse(await file.text()));
      if (visits.length === 0) throw new Error("empty");
      setHistory({ file: file.name, visits });
    } catch {
      toast.error(t("history.failed"));
    }
  }

  const query = trpc.autopilot.suggestDay.useQuery(
    { date, useAI, activity: activity.length > 0 ? activity : undefined },
    { enabled: isOpen, staleTime: 30_000 },
  );
  const { data: projects } = trpc.projects.list.useQuery(undefined, {
    enabled: isOpen,
  });
  const createEntry = trpc.time.create.useMutation();
  const recordDecision = trpc.autopilot.recordDecision.useMutation();
  const autoApply = trpc.autopilot.autoApply.useMutation();
  const restoreDismissed = trpc.autopilot.restoreDismissed.useMutation();

  const suggestions = (query.data?.suggestions ?? []) as Suggestion[];
  const threshold = query.data?.threshold ?? null;
  const autoApplyAllowed = query.data?.autoApplyAllowed ?? false;

  const timeFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  const draftOf = (s: Suggestion): Draft =>
    drafts[s.key] ?? { description: s.description, projectId: s.projectId };

  const refresh = () => {
    void utils.autopilot.suggestDay.invalidate();
    void utils.time.invalidate();
    void utils.dashboard.invalidate();
  };

  async function apply(s: Suggestion) {
    // Uden session kan nøglen ikke scopes til brugeren; time.create kræver
    // alligevel login
    const userId = session?.user.id;
    if (!userId) throw new Error("no session");
    const draft = draftOf(s);
    const project = projects?.find((p) => p.id === draft.projectId);
    const entry = await createEntry.mutateAsync({
      description: draft.description.trim() || s.description,
      hours: s.hours,
      date,
      startTime: new Date(s.start).toISOString(),
      endTime: new Date(s.end).toISOString(),
      projectId: draft.projectId ?? undefined,
      clientId:
        project?.clientId ??
        (draft.projectId ? undefined : (s.clientId ?? undefined)),
      clientEntryId: await clientEntryIdFor(userId, s.key),
    });
    await recordDecision.mutateAsync({
      sourceKey: s.key,
      decision: "accepted",
      timeEntryId: entry.id,
      confidence: s.confidence,
    });
    for (const w of entry.complianceWarnings ?? []) toast.warning(w);
  }

  async function accept(s: Suggestion) {
    setBusy((b) => ({ ...b, [s.key]: true }));
    try {
      await apply(s);
      toast.success(t("toast.accepted"));
      refresh();
    } catch (error) {
      toastError(error, t("toast.failed"));
    } finally {
      setBusy((b) => ({ ...b, [s.key]: false }));
    }
  }

  async function dismiss(s: Suggestion) {
    setBusy((b) => ({ ...b, [s.key]: true }));
    try {
      await recordDecision.mutateAsync({
        sourceKey: s.key,
        decision: "dismissed",
      });
      refresh();
      toast(t("toast.dismissed"), {
        action: {
          label: t("toast.undo"),
          onClick: () => {
            restoreDismissed
              .mutateAsync({ sourceKey: s.key })
              .then(refresh)
              .catch((error: unknown) => toastError(error, t("toast.failed")));
          },
        },
      });
    } catch (error) {
      toastError(error, t("toast.failed"));
    } finally {
      setBusy((b) => ({ ...b, [s.key]: false }));
    }
  }

  // Autoføring: kun med en tærskel. Serveren bygger listen på ny (med AI,
  // hvis valgt) og vælger de sikre forslag, så klienten ikke fører en
  // forældet eller overlappende liste. Én gang pr. dato, tærskel og AI-valg.
  // biome-ignore lint/correctness/useExhaustiveDependencies: kører når data for en dato er hentet
  useEffect(() => {
    if (
      !isOpen ||
      threshold == null ||
      !autoApplyAllowed ||
      !query.data ||
      query.isFetching
    ) {
      return;
    }
    const runKey = `${orgKey}:${date}:${threshold}:${useAI}`;
    if (autoRan.current.has(runKey)) return;
    // Listen er allerede AI-forfinet, når AI er valgt: uden et sikkert
    // forslag er der intet at føre (og intet ekstra AI-kald). Nøglen låses
    // først, når der er noget at køre.
    // Serveren autofører kun kalenderforslag; browserhistorikken fra en
    // fil føres aldrig automatisk (prototype)
    const sure = autoApplicable(
      suggestions
        .filter((s) => s.source === "calendar")
        .map((s) => ({
          ...s,
          start: new Date(s.start),
          end: new Date(s.end),
          reason: s.reason as DaySuggestion["reason"],
        })),
      threshold,
    );
    if (sure.length === 0) return;
    autoRan.current.add(runKey);
    autoApply
      .mutateAsync({ date, useAI })
      .then((result) => {
        if (result.busy) {
          // En anden kørsel holdt låsen, og intet er ført: prøv igen, til
          // genforsøgene er brugt op (så bliver nøglen stående)
          const attempt = (busyAttempts.current.get(runKey) ?? 0) + 1;
          busyAttempts.current.set(runKey, attempt);
          const delay = busyRetryDelay(attempt);
          if (delay != null) {
            autoRan.current.delete(runKey);
            if (retryTimer.current) clearTimeout(retryTimer.current);
            retryTimer.current = setTimeout(
              () => setRetryTick((n) => n + 1),
              delay,
            );
          }
          return;
        }
        busyAttempts.current.delete(runKey);
        for (const w of result.warnings) toast.warning(w);
        if (result.applied > 0) {
          toast.success(t("toast.autoApplied", { count: result.applied }));
          refresh();
        }
      })
      .catch(() => {
        // Låst dag, manglende abonnement o.l.: forslagene bliver stående
      });
  }, [
    isOpen,
    query.data,
    query.isFetching,
    threshold,
    date,
    useAI,
    retryTick,
    orgKey,
  ]);

  // Et ventende genforsøg droppes, når skuffen lukkes
  useEffect(() => {
    if (isOpen) return;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    busyAttempts.current.clear();
  }, [isOpen]);

  if (!isOpen) return null;

  const ai = query.data?.ai;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <button
        type="button"
        aria-label={t("close")}
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="autopilot-title"
        className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-xl dark:bg-gray-900"
      >
        <header className="flex items-start justify-between gap-4 border-b border-gray-200 p-5 dark:border-gray-800">
          <div>
            <h2
              id="autopilot-title"
              className="text-base font-semibold text-gray-900 dark:text-white"
            >
              {t("title")}
            </h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              {threshold == null
                ? t("subtitleManual")
                : query.data && !autoApplyAllowed
                  ? t("subtitleAutoOlder")
                  : t("subtitleAuto", { threshold })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex flex-wrap items-center gap-3 border-b border-gray-200 px-5 py-3 dark:border-gray-800">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            {t("date")}
            <input
              type="date"
              value={date}
              max={toLocalDateStr(new Date())}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-700 dark:bg-gray-800"
            />
          </label>
          {query.data?.aiAvailable && (
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={useAI}
                onChange={(e) => setUseAI(e.target.checked)}
              />
              <Wand2 className="h-4 w-4" />
              {t("useAI")}
            </label>
          )}
          <div className="w-full">
            {history ? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <Globe className="h-4 w-4" />
                {t("history.loaded", {
                  count: activity.length,
                  file: history.file,
                })}
                <button
                  type="button"
                  onClick={() => setHistory(null)}
                  className="rounded px-1 text-gray-600 underline hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                >
                  {t("history.remove")}
                </button>
              </p>
            ) : (
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-gray-700 focus-within:ring-2 focus-within:ring-blue-500 dark:text-gray-300">
                <Globe className="h-4 w-4" />
                <span className="underline">{t("history.import")}</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => {
                    void loadHistory(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t("history.help")}
            </p>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {ai?.status === "used" && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t("aiUsed", { model: ai.model ?? "", count: ai.refined })}
            </p>
          )}
          {ai?.status === "consentRequired" && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
              {t("aiConsentRequired")}
            </p>
          )}

          {query.isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
            </div>
          ) : query.error ? (
            <p className="text-sm text-red-700 dark:text-red-400">
              {t("loadFailed")}
            </p>
          ) : suggestions.length === 0 ? (
            <div className="py-10 text-center">
              <Sparkles className="mx-auto h-6 w-6 text-gray-400" />
              <p className="mt-2 text-sm font-medium text-gray-900 dark:text-white">
                {t("empty.title")}
              </p>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                {t("empty.body")}
              </p>
            </div>
          ) : (
            suggestions.map((s) => {
              const Icon = SOURCE_ICON[s.source];
              const draft = draftOf(s);
              const working = !!busy[s.key];
              return (
                <article
                  key={s.key}
                  className="rounded-lg border border-gray-200 p-4 dark:border-gray-800"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                      <Icon className="h-3.5 w-3.5" />
                      {t(`source.${s.source}`)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${confidenceTone(s.confidence)}`}
                    >
                      {t("confidence", { value: s.confidence })}
                    </span>
                    <span className="tabular-nums text-gray-600 dark:text-gray-400">
                      {timeFmt.format(new Date(s.start))}–
                      {timeFmt.format(new Date(s.end))} ·{" "}
                      {t("hours", { hours: s.hours })}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                    {t(`reason.${s.reason.code}`, s.reason.params ?? {})}
                  </p>
                  <div className="mt-3 space-y-2">
                    <label className="block">
                      <span className="sr-only">{t("description")}</span>
                      <input
                        type="text"
                        value={draft.description}
                        maxLength={500}
                        onChange={(e) =>
                          setDrafts((d) => ({
                            ...d,
                            [s.key]: { ...draft, description: e.target.value },
                          }))
                        }
                        className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800"
                      />
                    </label>
                    <ProjectSelect
                      projects={projects}
                      value={draft.projectId}
                      onChange={(projectId) =>
                        setDrafts((d) => ({
                          ...d,
                          [s.key]: { ...draft, projectId },
                        }))
                      }
                      placeholder={t("noProject")}
                      allowClear
                    />
                  </div>
                  <div className="mt-3 flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => dismiss(s)}
                      disabled={working}
                    >
                      {t("dismiss")}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => accept(s)}
                      isLoading={working}
                      leftIcon={<Check className="h-4 w-4" />}
                    >
                      {t("accept")}
                    </Button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
