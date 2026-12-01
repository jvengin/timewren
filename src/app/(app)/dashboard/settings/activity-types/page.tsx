"use client";

import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ListChecks,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/dashboard-nav";
import { Button } from "@/components/ui/Button";
import { useOrgRole } from "@/hooks/useOrgRole";
import type { RouterOutputs } from "@/lib/trpc/routers";
import { trpc } from "@/providers/trpc-provider";

type ActivityType = RouterOutputs["activityTypes"]["list"][number];

const ACTIVITY_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#eab308",
  "#84cc16",
  "#22c55e",
  "#10b981",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
];

const DEFAULT_COLOR = ACTIVITY_COLORS[9];

const CARD =
  "rounded-xl border border-gray-200/80 bg-white dark:border-gray-800 dark:bg-gray-900";

const INPUT =
  "block w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tt-fokus";

const ICON_BUTTON =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tt-fokus disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-wait aria-disabled:opacity-60 sm:h-8 sm:w-8 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white";

/** Farveknapper: ét valg ad gangen, valgt farve har en ring. */
function ColorSwatches({
  value,
  onSelect,
  label,
  labelledBy,
  colorOptionLabel,
}: {
  value: string;
  onSelect: (color: string) => void;
  label?: string;
  labelledBy?: string;
  colorOptionLabel: (color: string) => string;
}) {
  return (
    <fieldset
      aria-label={label}
      aria-labelledby={labelledBy}
      className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0"
    >
      {ACTIVITY_COLORS.map((c) => {
        const selected = value.toLowerCase() === c;
        return (
          <button
            key={c}
            type="button"
            onClick={() => onSelect(c)}
            aria-pressed={selected}
            aria-label={colorOptionLabel(c)}
            className={`h-7 w-7 rounded-full transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tt-fokus ${
              selected
                ? "ring-2 ring-gray-500 ring-offset-2 dark:ring-gray-300 dark:ring-offset-gray-900"
                : ""
            }`}
            style={{ backgroundColor: c }}
          />
        );
      })}
    </fieldset>
  );
}

function ActiveRow({
  type,
  index,
  total,
  moving,
  onMove,
  onChanged,
  readOnly,
}: {
  type: ActivityType;
  index: number;
  total: number;
  moving: boolean;
  onMove: (index: number, delta: -1 | 1) => void;
  onChanged: () => void;
  /** Teammedlem uden admin: kun visning (serveren afviser ændringer) */
  readOnly: boolean;
}) {
  const t = useTranslations("settingsActivityTypes");
  const [draft, setDraft] = useState(type.name);
  const [colorOpen, setColorOpen] = useState(false);
  const cancelRename = useRef(false);
  const colorButton = useRef<HTMLButtonElement>(null);
  const colorPanelId = useId();

  // Hold feltet i takt med serveren (efter gem, omdøbning andetsteds)
  useEffect(() => {
    setDraft(type.name);
  }, [type.name]);

  const update = trpc.activityTypes.update.useMutation({
    onSuccess: onChanged,
    onError: (e) => toast.error(e.message),
  });
  const archive = trpc.activityTypes.archive.useMutation({
    onSuccess: () => {
      toast.success(t("archived"));
      onChanged();
    },
    onError: (e) => toast.error(e.message),
  });

  const commitName = () => {
    if (cancelRename.current) {
      cancelRename.current = false;
      setDraft(type.name);
      return;
    }
    const next = draft.trim();
    if (!next || next === type.name) {
      setDraft(type.name);
      return;
    }
    update.mutate(
      { id: type.id, name: next },
      {
        onSuccess: () => toast.success(t("renamed")),
        onError: () => setDraft(type.name),
      },
    );
  };

  const closeColors = () => {
    setColorOpen(false);
    colorButton.current?.focus();
  };

  if (readOnly) {
    return (
      <li className="flex items-center gap-3 px-4 py-2.5">
        <span
          className="h-4 w-4 shrink-0 rounded-full"
          style={{ backgroundColor: type.color }}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-sm text-gray-900 dark:text-white">
          {type.name}
        </span>
      </li>
    );
  }

  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-2">
        <button
          ref={colorButton}
          type="button"
          onClick={() => setColorOpen((open) => !open)}
          aria-expanded={colorOpen}
          aria-controls={colorPanelId}
          aria-label={t("changeColor", { name: type.name })}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tt-fokus sm:h-8 sm:w-8 dark:hover:bg-gray-800"
        >
          <span
            className="h-4 w-4 rounded-full"
            style={{ backgroundColor: type.color }}
            aria-hidden="true"
          />
        </button>
        <input
          type="text"
          value={draft}
          maxLength={255}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              cancelRename.current = true;
              e.currentTarget.blur();
            }
          }}
          aria-label={t("rename", { name: type.name })}
          className={`${INPUT} min-w-0 flex-1`}
        />
        {type.isDefault && (
          <span className="hidden shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600 sm:inline dark:bg-gray-800 dark:text-gray-300">
            {t("defaultBadge")}
          </span>
        )}
        <button
          type="button"
          onClick={() => onMove(index, -1)}
          disabled={index === 0}
          aria-disabled={moving || undefined}
          aria-label={t("moveUp", { name: type.name })}
          className={ICON_BUTTON}
        >
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onMove(index, 1)}
          disabled={index === total - 1}
          aria-disabled={moving || undefined}
          aria-label={t("moveDown", { name: type.name })}
          className={ICON_BUTTON}
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => archive.mutate({ id: type.id })}
          disabled={archive.isPending}
          aria-label={t("archive", { name: type.name })}
          className={ICON_BUTTON}
        >
          <Archive className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {colorOpen && (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape lukker farvevælgeren; knapperne i den er de interaktive elementer
        <div
          id={colorPanelId}
          className="mt-2 pl-0 sm:pl-10"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              closeColors();
            }
          }}
        >
          <ColorSwatches
            value={type.color}
            label={t("colorGroup", { name: type.name })}
            colorOptionLabel={(color) => t("colorOption", { color })}
            onSelect={(color) => {
              setColorOpen(false);
              if (color === type.color.toLowerCase()) return;
              update.mutate(
                { id: type.id, color },
                { onSuccess: () => toast.success(t("colorChanged")) },
              );
            }}
          />
        </div>
      )}
    </li>
  );
}

function ArchivedRow({
  type,
  onChanged,
  readOnly,
}: {
  type: ActivityType;
  onChanged: () => void;
  readOnly: boolean;
}) {
  const t = useTranslations("settingsActivityTypes");
  const restore = trpc.activityTypes.update.useMutation({
    onSuccess: () => {
      toast.success(t("restored"));
      onChanged();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span
        className="h-4 w-4 shrink-0 rounded-full opacity-60"
        style={{ backgroundColor: type.color }}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate text-sm text-gray-500 dark:text-gray-400">
        {type.name}
      </span>
      {!readOnly && (
        <Button
          variant="outline"
          size="sm"
          leftIcon={<ArchiveRestore className="h-4 w-4" />}
          isLoading={restore.isPending}
          aria-label={t("restoreLabel", { name: type.name })}
          onClick={() => restore.mutate({ id: type.id, isArchived: false })}
        >
          {t("restore")}
        </Button>
      )}
    </li>
  );
}

export default function ActivityTypesSettingsPage() {
  const fid = useId();
  const t = useTranslations("settingsActivityTypes");
  const utils = trpc.useUtils();
  // Ændringer kræver ejer/admin (solo-freelancere er altid ejer)
  const { canManage } = useOrgRole();
  const readOnly = !canManage;
  const {
    data: types,
    isLoading,
    isError,
    refetch,
  } = trpc.activityTypes.list.useQuery({ includeArchived: true });

  const [name, setName] = useState("");
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [showArchived, setShowArchived] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  /** Typelisten og vælgeren ved tidsregistrering viser samme data. */
  const invalidate = () => {
    void utils.activityTypes.list.invalidate();
    void utils.activityTypes.picker.invalidate();
  };

  const create = trpc.activityTypes.create.useMutation({
    onSuccess: () => {
      toast.success(t("created"));
      setName("");
      invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const reorder = trpc.activityTypes.reorder.useMutation({
    onSettled: invalidate,
    onError: (e) => toast.error(e.message),
  });

  const starter = trpc.activityTypes.createStarterSet.useMutation({
    onSuccess: ({ created }) => {
      if (created > 0) {
        toast.success(t("starterCreated", { count: created }));
      } else {
        toast.info(t("starterExists"));
      }
      invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const active = (types ?? []).filter((x) => !x.isArchived);
  const archived = (types ?? []).filter((x) => x.isArchived);
  const hasNoTypes = !!types && types.length === 0;

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (reorder.isPending || target < 0 || target >= active.length) return;
    const ids = active.map((x) => x.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const moved = active[index];
    reorder.mutate(
      { ids },
      {
        onSuccess: () =>
          setAnnouncement(
            t("moved", {
              name: moved.name,
              position: target + 1,
              total: active.length,
            }),
          ),
      },
    );
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ name: trimmed, color });
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} description={t("description")} />

      {readOnly && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {t("readOnlyHint")}
        </p>
      )}

      {/* Opret ny aktivitetstype */}
      {!readOnly && (
        <form onSubmit={submit} className={`${CARD} p-6`}>
          <h2 className="mb-4 text-sm font-semibold text-gray-900 dark:text-white">
            {t("createTitle")}
          </h2>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1">
              <label
                htmlFor={`${fid}-name`}
                className="text-xs font-medium text-gray-700 dark:text-gray-300"
              >
                {t("name")}
              </label>
              <input
                id={`${fid}-name`}
                type="text"
                value={name}
                maxLength={255}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                className={`${INPUT} mt-1`}
              />
            </div>
            <div>
              <span
                id={`${fid}-color`}
                className="text-xs font-medium text-gray-700 dark:text-gray-300"
              >
                {t("color")}
              </span>
              <div className="mt-1">
                <ColorSwatches
                  value={color}
                  onSelect={setColor}
                  labelledBy={`${fid}-color`}
                  colorOptionLabel={(c) => t("colorOption", { color: c })}
                />
              </div>
            </div>
            <Button
              type="submit"
              leftIcon={<Plus className="h-4 w-4" />}
              disabled={!name.trim()}
              isLoading={create.isPending}
            >
              {t("create")}
            </Button>
          </div>
        </form>
      )}

      {isLoading && (
        <div className={`${CARD} p-6`} role="status">
          <span className="sr-only">{t("loading")}</span>
          <div className="space-y-3" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-8 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800"
              />
            ))}
          </div>
        </div>
      )}

      {isError && (
        <div
          className={`${CARD} flex flex-wrap items-center justify-between gap-3 p-6`}
          role="alert"
        >
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {t("loadError")}
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {/* Ingen typer overhovedet: tilbyd startsættet */}
      {hasNoTypes && (
        <div
          className={`${CARD} border-dashed px-6 py-10 text-center dark:border-gray-700`}
        >
          <ListChecks
            className="mx-auto h-8 w-8 text-gray-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-sm font-semibold text-gray-900 dark:text-white">
            {t("emptyTitle")}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">
            {t("emptyDescription")}
          </p>
          {!readOnly && (
            <Button
              className="mt-4"
              onClick={() => starter.mutate()}
              isLoading={starter.isPending}
            >
              {t("createStarter")}
            </Button>
          )}
        </div>
      )}

      {/* Aktive typer */}
      {active.length > 0 && (
        <section aria-labelledby={`${fid}-list`}>
          <div className="mb-2">
            <h2
              id={`${fid}-list`}
              className="text-sm font-semibold text-gray-900 dark:text-white"
            >
              {t("listTitle")}
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t("listHint")}
            </p>
          </div>
          <ul
            className={`${CARD} divide-y divide-gray-100 overflow-hidden dark:divide-gray-800/50`}
          >
            {active.map((type, index) => (
              <ActiveRow
                key={type.id}
                type={type}
                index={index}
                total={active.length}
                moving={reorder.isPending}
                onMove={move}
                onChanged={invalidate}
                readOnly={readOnly}
              />
            ))}
          </ul>
        </section>
      )}

      {/* Arkiverede typer */}
      {archived.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setShowArchived((open) => !open)}
            aria-expanded={showArchived}
            aria-controls={`${fid}-archived`}
            className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-medium text-gray-700 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tt-fokus dark:text-gray-300 dark:hover:text-white"
          >
            {showArchived ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
            {t("archivedToggle", { count: archived.length })}
          </button>
          <div id={`${fid}-archived`} hidden={!showArchived} className="mt-2">
            <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
              {t("archivedHint")}
            </p>
            <ul
              className={`${CARD} divide-y divide-gray-100 overflow-hidden dark:divide-gray-800/50`}
            >
              {archived.map((type) => (
                <ArchivedRow
                  key={type.id}
                  type={type}
                  onChanged={invalidate}
                  readOnly={readOnly}
                />
              ))}
            </ul>
          </div>
        </section>
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
