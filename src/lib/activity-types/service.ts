import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { st, tr } from "@/i18n/server-text";
import type { db as dbClient } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/pg-errors";
import { activityTypes, projectActivityTypes } from "@/lib/db/schema";
import { auditDiff, logOrgAudit, pickAuditFields } from "@/lib/org-audit";

/**
 * Aktivitetstyper (#459, #1418): org'ens aktiviteter som dimension på
 * tidsregistreringer. Logikken deles af enterprise-routeren og den almindelige
 * `activityTypes`-router, så alle konti kan definere typerne én gang og bruge
 * dem på alle kunder. Alt er scopet på organisationen.
 */

type Db = typeof dbClient;

export type ActivityTypeRow = typeof activityTypes.$inferSelect;

const ACTIVITY_AUDIT_FIELDS = [
  "name",
  "color",
  "payrollCode",
  "isDefault",
  "isArchived",
  "defaultBillable",
] as const;

/**
 * Typen med dette id, hvis den hører til organisationen. Slås op på id og
 * sammenlignes på organisationen her, så en anden orgs type aldrig returneres.
 */
export async function findOrgActivityType(
  db: Pick<Db, "query">,
  orgId: string,
  id: string,
): Promise<ActivityTypeRow | undefined> {
  const type = await db.query.activityTypes.findFirst({
    where: and(
      eq(activityTypes.id, id),
      eq(activityTypes.organizationId, orgId),
    ),
  });
  return type && type.organizationId === orgId ? type : undefined;
}

export async function assertOrgActivityType(
  db: Pick<Db, "query">,
  orgId: string,
  id: string,
): Promise<ActivityTypeRow> {
  const type = await findOrgActivityType(db, orgId, id);
  if (!type) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: await tr("serverErrors", "enterprise.activityTypeNotInOrg"),
    });
  }
  return type;
}

function rethrowDuplicateName(err: unknown): never {
  if (isUniqueViolation(err)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: st("enterprise.activityTypeNameExists"),
    });
  }
  throw err;
}

/** Org'ens aktivitetstyper i rækkefølge (sortOrder, navn). */
export function listOrgActivityTypes(
  db: Pick<Db, "query">,
  orgId: string,
  opts: { includeArchived?: boolean } = {},
): Promise<ActivityTypeRow[]> {
  return db.query.activityTypes.findMany({
    where: opts.includeArchived
      ? eq(activityTypes.organizationId, orgId)
      : and(
          eq(activityTypes.organizationId, orgId),
          eq(activityTypes.isArchived, false),
        ),
    orderBy: [asc(activityTypes.sortOrder), asc(activityTypes.name)],
  });
}

/**
 * Tilladt-listerne for org'ens projekter: projectId → aktivitetstype-id'er.
 * Et projekt uden rækker er ikke med (= alle aktive typer er tilladt).
 * Joinet på typens organisation, så kun org'ens egne lister læses.
 */
export async function loadProjectAllowLists(
  db: Db,
  orgId: string,
): Promise<Record<string, string[]>> {
  const rows = await db
    .select({
      projectId: projectActivityTypes.projectId,
      activityTypeId: projectActivityTypes.activityTypeId,
    })
    .from(projectActivityTypes)
    .innerJoin(
      activityTypes,
      eq(activityTypes.id, projectActivityTypes.activityTypeId),
    )
    .where(eq(activityTypes.organizationId, orgId));
  const map: Record<string, string[]> = {};
  for (const row of rows) {
    const list = map[row.projectId] ?? [];
    list.push(row.activityTypeId);
    map[row.projectId] = list;
  }
  return map;
}

export type CreateActivityTypeInput = {
  name: string;
  color: string;
  payrollCode?: string | null;
  isDefault: boolean;
  defaultBillable: boolean | null;
};

/** Ny aktivitetstype, lagt sidst. */
export async function createActivityType(
  db: Db,
  orgId: string,
  actorUserId: string,
  input: CreateActivityTypeInput,
): Promise<ActivityTypeRow> {
  const existing = await db.query.activityTypes.findMany({
    where: eq(activityTypes.organizationId, orgId),
    columns: { sortOrder: true },
  });
  const sortOrder =
    existing.length > 0 ? Math.max(...existing.map((t) => t.sortOrder)) + 1 : 0;
  try {
    return await db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(activityTypes)
          .set({ isDefault: false })
          .where(eq(activityTypes.organizationId, orgId));
      }
      const [created] = await tx
        .insert(activityTypes)
        .values({
          organizationId: orgId,
          name: input.name,
          color: input.color,
          payrollCode: input.payrollCode || null,
          isDefault: input.isDefault,
          defaultBillable: input.defaultBillable,
          sortOrder,
        })
        .returning();
      await logOrgAudit(tx, orgId, actorUserId, "activity_type_created", {
        metadata: {
          activityTypeId: created.id,
          ...pickAuditFields(created, ACTIVITY_AUDIT_FIELDS),
        },
      });
      return created;
    });
  } catch (err) {
    rethrowDuplicateName(err);
  }
}

export type UpdateActivityTypeInput = {
  id: string;
  name?: string;
  color?: string;
  payrollCode?: string | null;
  isDefault?: boolean;
  isArchived?: boolean;
  defaultBillable?: boolean | null;
};

/** Navn/farve/lønart/standard/arkiveret/fakturerbar. */
export async function updateActivityType(
  db: Db,
  orgId: string,
  actorUserId: string,
  input: UpdateActivityTypeInput,
): Promise<ActivityTypeRow> {
  const before = await assertOrgActivityType(db, orgId, input.id);
  const { id, ...patch } = input;
  try {
    return await db.transaction(async (tx) => {
      if (patch.isDefault === true) {
        await tx
          .update(activityTypes)
          .set({ isDefault: false })
          .where(eq(activityTypes.organizationId, orgId));
      }
      const [updated] = await tx
        .update(activityTypes)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
          ...(patch.payrollCode !== undefined
            ? { payrollCode: patch.payrollCode || null }
            : {}),
          ...(patch.isDefault !== undefined
            ? { isDefault: patch.isDefault }
            : {}),
          ...(patch.isArchived !== undefined
            ? { isArchived: patch.isArchived }
            : {}),
          ...(patch.defaultBillable !== undefined
            ? { defaultBillable: patch.defaultBillable }
            : {}),
        })
        .where(
          and(
            eq(activityTypes.id, id),
            eq(activityTypes.organizationId, orgId),
          ),
        )
        .returning();
      const diff = auditDiff(
        pickAuditFields(before, ACTIVITY_AUDIT_FIELDS),
        pickAuditFields(updated, ACTIVITY_AUDIT_FIELDS),
      );
      if (Object.keys(diff).length > 0) {
        await logOrgAudit(
          tx,
          orgId,
          actorUserId,
          diff.isArchived?.to === true
            ? "activity_type_archived"
            : "activity_type_updated",
          { metadata: { activityTypeId: id, name: updated.name, diff } },
        );
      }
      return updated;
    });
  } catch (err) {
    rethrowDuplicateName(err);
  }
}

/**
 * Arkivér (aldrig slet: poster peger på typen og skal stadig kunne
 * rapporteres). Fjernes samtidig fra projekternes tilladt-lister, så den ikke
 * dukker op som standardrække.
 */
export async function archiveActivityType(
  db: Db,
  orgId: string,
  actorUserId: string,
  id: string,
): Promise<{ id: string; archived: true }> {
  const type = await assertOrgActivityType(db, orgId, id);
  await db.transaction(async (tx) => {
    await tx
      .update(activityTypes)
      .set({ isArchived: true, isDefault: false })
      .where(
        and(eq(activityTypes.id, id), eq(activityTypes.organizationId, orgId)),
      );
    await tx
      .delete(projectActivityTypes)
      .where(eq(projectActivityTypes.activityTypeId, id));
    if (!type.isArchived) {
      await logOrgAudit(tx, orgId, actorUserId, "activity_type_archived", {
        metadata: { activityTypeId: id, name: type.name },
      });
    }
  });
  return { id, archived: true };
}

/** Ny rækkefølge; alle id'er skal være org'ens egne. */
export async function reorderActivityTypes(
  db: Db,
  orgId: string,
  ids: readonly string[],
): Promise<{ count: number }> {
  const own = await db.query.activityTypes.findMany({
    where: and(
      eq(activityTypes.organizationId, orgId),
      inArray(activityTypes.id, [...ids]),
    ),
    columns: { id: true, organizationId: true },
  });
  const ownIds = new Set(
    own.filter((t) => t.organizationId === orgId).map((t) => t.id),
  );
  if (ownIds.size !== new Set(ids).size || ids.some((id) => !ownIds.has(id))) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: await tr("serverErrors", "enterprise.activityTypesNotInOrg"),
    });
  }
  await db.transaction(async (tx) => {
    for (const [index, id] of ids.entries()) {
      await tx
        .update(activityTypes)
        .set({ sortOrder: index })
        .where(
          and(
            eq(activityTypes.id, id),
            eq(activityTypes.organizationId, orgId),
          ),
        );
    }
  });
  return { count: ids.length };
}

// ---------------------------------------------------------------------------
// Aktivitet på en tidspost (#1418)
// ---------------------------------------------------------------------------

export type EntryActivityViolation = "notInOrg" | "archived" | "notAllowed";

/**
 * Må posten få denne aktivitet? Ren regel, så den kan testes uden DB.
 *
 * - Typen skal høre til postens organisation.
 * - En arkiveret type kan ikke vælges, men en post der allerede har den,
 *   beholder den (`unchanged`).
 * - Har projektet en tilladt-liste (ikke tom), skal typen være på den, når
 *   aktiviteten eller projektet ændres.
 */
export function entryActivityViolation(params: {
  type: Pick<ActivityTypeRow, "id" | "organizationId" | "isArchived"> | null;
  orgId: string | null;
  allowedIds: readonly string[];
  unchanged?: boolean;
}): EntryActivityViolation | null {
  const { type, orgId, allowedIds, unchanged = false } = params;
  if (!type || !orgId || type.organizationId !== orgId) return "notInOrg";
  if (unchanged) return null;
  if (type.isArchived) return "archived";
  if (allowedIds.length > 0 && !allowedIds.includes(type.id)) {
    return "notAllowed";
  }
  return null;
}

/** Projektets tilladt-liste (tom = alle org'ens aktive typer). */
export async function loadProjectAllowList(
  db: Pick<Db, "select">,
  projectId: string,
): Promise<string[]> {
  const rows = await db
    .select({ activityTypeId: projectActivityTypes.activityTypeId })
    .from(projectActivityTypes)
    .where(eq(projectActivityTypes.projectId, projectId));
  return rows.map((r) => r.activityTypeId);
}

/**
 * Tjek aktiviteten på en ny eller redigeret tidspost og kast en brugerfejl,
 * hvis den ikke må bruges. `activityTypeId` null/udeladt er altid gyldig
 * (aktivitet er valgfri).
 */
export async function assertEntryActivityType(
  db: Pick<Db, "query" | "select">,
  params: {
    orgId: string | null;
    activityTypeId: string | null | undefined;
    projectId: string | null | undefined;
    unchanged?: boolean;
  },
): Promise<void> {
  const { orgId, activityTypeId, projectId } = params;
  if (!activityTypeId) return;
  const type = orgId
    ? ((await findOrgActivityType(db, orgId, activityTypeId)) ?? null)
    : null;
  const allowedIds =
    type && projectId ? await loadProjectAllowList(db, projectId) : [];
  const violation = entryActivityViolation({
    type,
    orgId,
    allowedIds,
    unchanged: params.unchanged,
  });
  if (!violation) return;
  if (violation === "notInOrg") {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: await tr("serverErrors", "enterprise.activityTypeNotInOrg"),
    });
  }
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: await tr(
      "serverErrors",
      violation === "archived"
        ? "time.activityTypeArchived"
        : "time.activityTypeNotAllowed",
    ),
  });
}

/**
 * Aktiviteten på en ny post. Med `dropInvalid` (timer-stop og afspilning fra
 * offline-køen, hvor tiden allerede er registreret) gemmes posten uden
 * aktivitet, hvis aktiviteten imens er arkiveret, fjernet fra projektet eller
 * ukendt, i stedet for at blive afvist. Kun aktivitetstjekkets egne afvisninger
 * sluges; alt andet (fx en DB-fejl) kastes videre.
 */
export async function resolveActivityForCreate(
  db: Pick<Db, "query" | "select">,
  params: {
    orgId: string | null;
    activityTypeId: string | null | undefined;
    projectId: string | null | undefined;
    dropInvalid: boolean;
  },
): Promise<string | null> {
  const activityTypeId = params.activityTypeId ?? null;
  try {
    await assertEntryActivityType(db, {
      orgId: params.orgId,
      activityTypeId,
      projectId: params.projectId,
    });
    return activityTypeId;
  } catch (err) {
    if (params.dropInvalid && isActivityRejection(err)) return null;
    throw err;
  }
}

function isActivityRejection(err: unknown): boolean {
  return (
    err instanceof TRPCError &&
    (err.code === "BAD_REQUEST" || err.code === "NOT_FOUND")
  );
}

/**
 * Skal en eksisterende aktivitet fjernes, når posten flyttes til et andet
 * projekt? Ja, hvis typen ikke (længere) er org'ens, eller hvis den er aktiv
 * og ikke på det nye projekts tilladt-liste. En arkiveret type beholdes, så
 * historikken står. Samme regel ved enkelt-redigering og masseflytning.
 */
export function activityDroppedOnProjectChange(
  type: Pick<ActivityTypeRow, "id" | "isArchived"> | null | undefined,
  allowedIds: readonly string[],
): boolean {
  if (!type) return true;
  if (type.isArchived) return false;
  return allowedIds.length > 0 && !allowedIds.includes(type.id);
}

/**
 * Aktiviteterne der skal fjernes, når poster med dem flyttes til `projectId`
 * (masseflytning).
 */
export async function activitiesDroppedOnMove(
  db: Pick<Db, "query" | "select">,
  params: {
    orgId: string | null;
    projectId: string;
    activityTypeIds: readonly (string | null)[];
  },
): Promise<Set<string>> {
  const ids = [
    ...new Set(params.activityTypeIds.filter((id): id is string => !!id)),
  ];
  const dropped = new Set<string>();
  if (ids.length === 0) return dropped;
  const allowedIds = await loadProjectAllowList(db, params.projectId);
  for (const id of ids) {
    const type = params.orgId
      ? await findOrgActivityType(db, params.orgId, id)
      : undefined;
    if (activityDroppedOnProjectChange(type, allowedIds)) dropped.add(id);
  }
  return dropped;
}

/**
 * Aktiviteten en redigeret post skal gemmes med. `undefined` = rør ikke
 * kolonnen.
 *
 * - `requested` null: fjern aktiviteten.
 * - `requested` udeladt og projektet uændret: uændret.
 * - `requested` udeladt og projektet skiftet: den eksisterende aktivitet
 *   beholdes, hvis den er tilladt på det nye projekt (eller arkiveret, så
 *   historikken står), ellers fjernes den. Klienter uden aktivitetsvælger må
 *   ikke få et projektskift afvist.
 * - Ellers valideres den valgte aktivitet. En uændret aktivitet på et
 *   uændret projekt godtages, også hvis typen siden er arkiveret eller
 *   fjernet fra projektets liste.
 */
export async function resolveActivityForUpdate(
  db: Pick<Db, "query" | "select">,
  params: {
    orgId: string | null;
    existing: { activityTypeId: string | null; projectId: string | null };
    requested: string | null | undefined;
    projectId: string | null;
  },
): Promise<string | null | undefined> {
  const { orgId, existing, requested, projectId } = params;
  const projectChanged = projectId !== existing.projectId;
  if (requested === null) return null;
  if (requested === undefined) {
    if (!projectChanged || !existing.activityTypeId) return undefined;
    const type = orgId
      ? await findOrgActivityType(db, orgId, existing.activityTypeId)
      : undefined;
    const allowedIds =
      type && !type.isArchived && projectId
        ? await loadProjectAllowList(db, projectId)
        : [];
    return activityDroppedOnProjectChange(type, allowedIds) ? null : undefined;
  }
  await assertEntryActivityType(db, {
    orgId,
    activityTypeId: requested,
    projectId,
    unchanged: requested === existing.activityTypeId && !projectChanged,
  });
  return requested;
}

// ---------------------------------------------------------------------------
// Startsæt (#1418)
// ---------------------------------------------------------------------------

/** Neutrale startaktiviteter; navnene oversættes ved oprettelsen. */
export const STARTER_ACTIVITY_TYPES = [
  { key: "administration", color: "#8b5cf6" },
  { key: "meetings", color: "#f59e0b" },
  { key: "advisory", color: "#3b82f6" },
  { key: "clientContact", color: "#10b981" },
  { key: "other", color: "#6b7280" },
] as const;

/**
 * Opret startsættet, når org'en slet ingen aktivitetstyper har (heller ikke
 * arkiverede). Returnerer antallet af oprettede typer (0 = havde allerede).
 */
export async function createStarterActivityTypes(
  db: Db,
  orgId: string,
  actorUserId: string,
): Promise<{ created: number }> {
  const any = await db.query.activityTypes.findFirst({
    where: eq(activityTypes.organizationId, orgId),
    columns: { id: true },
  });
  if (any) return { created: 0 };
  const names = await Promise.all(
    STARTER_ACTIVITY_TYPES.map((t) =>
      tr("serverMisc", `activityTypes.starter.${t.key}`),
    ),
  );
  const rows = await db
    .insert(activityTypes)
    .values(
      STARTER_ACTIVITY_TYPES.map((t, index) => ({
        organizationId: orgId,
        name: names[index],
        color: t.color,
        sortOrder: index,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: activityTypes.id });
  if (rows.length > 0) {
    await logOrgAudit(db, orgId, actorUserId, "activity_type_created", {
      metadata: {
        reason: "starter_set",
        name: names.join(", "),
        count: rows.length,
      },
    });
  }
  return { created: rows.length };
}

// ---------------------------------------------------------------------------
// Tilladt-liste pr. projekt (#459, #1418)
// ---------------------------------------------------------------------------

/** Dedupliker og kræv at alle id'er er org'ens aktive aktivitetstyper. */
export async function assertActiveOrgActivityTypes(
  db: Db,
  orgId: string,
  ids: readonly string[],
): Promise<string[]> {
  const wanted = Array.from(new Set(ids));
  if (wanted.length === 0) return wanted;
  const own = await db.query.activityTypes.findMany({
    where: and(
      eq(activityTypes.organizationId, orgId),
      eq(activityTypes.isArchived, false),
      inArray(activityTypes.id, wanted),
    ),
    columns: { id: true },
  });
  if (own.length !== wanted.length) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: await tr("serverErrors", "enterprise.activityTypesUnknown"),
    });
  }
  return wanted;
}

/** Erstat tilladt-listen atomisk på et eller flere (org-verificerede) projekter. */
export async function replaceProjectActivityTypes(
  db: Db,
  projectIds: readonly string[],
  activityTypeIds: readonly string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(projectActivityTypes)
      .where(inArray(projectActivityTypes.projectId, [...projectIds]));
    if (activityTypeIds.length > 0) {
      await tx
        .insert(projectActivityTypes)
        .values(
          projectIds.flatMap((projectId) =>
            activityTypeIds.map((activityTypeId) => ({
              projectId,
              activityTypeId,
            })),
          ),
        )
        .onConflictDoNothing();
    }
  });
}
