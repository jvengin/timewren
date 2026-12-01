import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { st, tr } from "@/i18n/server-text";
import {
  archiveActivityType,
  assertActiveOrgActivityTypes,
  createActivityType,
  createStarterActivityTypes,
  listOrgActivityTypes,
  loadProjectAllowList,
  loadProjectAllowLists,
  reorderActivityTypes,
  replaceProjectActivityTypes,
  updateActivityType,
} from "@/lib/activity-types/service";
import type { db as dbClient } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import {
  protectedProcedure,
  router,
  subscribedOrgAdminProcedure,
} from "../trpc";

/**
 * Aktivitetstyper for alle konti (#1418): typerne defineres én gang pr.
 * organisation (bogføring, moms, møder …) og vælges på tidsposter for alle
 * kunder og projekter. Samme tabel og logik som enterprise-modulet
 * (src/lib/activity-types/service.ts); enterprise-routeren er uændret.
 *
 * Læsning: alle i organisationen. Skrivning: aktivt abonnement + admin/ejer
 * (en solo-freelancer er altid ejer), så et teammedlem ikke ændrer de fælles
 * typer.
 */

/** Den aktive organisation. isAuthed afviser allerede kald uden org. */
async function requireOrgId(ctx: { orgId?: string | null }): Promise<string> {
  if (!ctx.orgId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: await tr("serverErrors", "enterprise.mw.noActiveOrg"),
    });
  }
  return ctx.orgId;
}

/** Projektet skal høre til organisationen. */
async function assertOrgProject(
  db: typeof dbClient,
  orgId: string,
  projectId: string,
): Promise<void> {
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.organizationId, orgId)),
    columns: { id: true, organizationId: true },
  });
  if (!project || project.organizationId !== orgId) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: await tr("serverErrors", "enterprise.projectNotInOrg"),
    });
  }
}

const colorString = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, { error: () => st("zod.invalidColor") });
const nameString = z.string().trim().min(1).max(255);

export const activityTypesRouter = router({
  /** Org'ens aktivitetstyper i rækkefølge (indstillinger). */
  list: protectedProcedure
    .input(z.object({ includeArchived: z.boolean().default(false) }).optional())
    .query(async ({ ctx, input }) =>
      listOrgActivityTypes(ctx.db, await requireOrgId(ctx), {
        includeArchived: input?.includeArchived ?? false,
      }),
    ),

  /**
   * Til vælgeren ved tidsregistrering: aktive typer og projekternes
   * tilladt-lister (projectId → id'er; et projekt uden liste tillader alle).
   */
  picker: protectedProcedure.query(async ({ ctx }) => {
    const orgId = await requireOrgId(ctx);
    const [types, allowedByProject] = await Promise.all([
      listOrgActivityTypes(ctx.db, orgId),
      loadProjectAllowLists(ctx.db, orgId),
    ]);
    return {
      types: types.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        isDefault: t.isDefault,
      })),
      allowedByProject,
    };
  }),

  create: subscribedOrgAdminProcedure
    .input(
      z.object({
        name: nameString,
        color: colorString.default("#6366f1"),
        // Fakturerbarhed for nye poster (#704): null = arv
        defaultBillable: z.boolean().nullable().default(null),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      createActivityType(ctx.db, await requireOrgId(ctx), ctx.session.user.id, {
        ...input,
        isDefault: false,
      }),
    ),

  update: subscribedOrgAdminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: nameString.optional(),
        color: colorString.optional(),
        isArchived: z.boolean().optional(),
        defaultBillable: z.boolean().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      updateActivityType(
        ctx.db,
        await requireOrgId(ctx),
        ctx.session.user.id,
        input,
      ),
    ),

  /** Arkivér (aldrig slet: poster peger på typen). */
  archive: subscribedOrgAdminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) =>
      archiveActivityType(
        ctx.db,
        await requireOrgId(ctx),
        ctx.session.user.id,
        input.id,
      ),
    ),

  reorder: subscribedOrgAdminProcedure
    .input(z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }))
    .mutation(async ({ ctx, input }) =>
      reorderActivityTypes(ctx.db, await requireOrgId(ctx), input.ids),
    ),

  /** Projektets tilladte aktiviteter (tom = alle aktive typer). */
  projectAllowList: protectedProcedure
    .input(z.object({ projectId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const orgId = await requireOrgId(ctx);
      await assertOrgProject(ctx.db, orgId, input.projectId);
      return {
        projectId: input.projectId,
        activityTypeIds: await loadProjectAllowList(ctx.db, input.projectId),
      };
    }),

  /**
   * Erstat projektets tilladt-liste. Tom liste = alle org'ens aktive typer.
   * Fx "Moms" kun på kunder med momsopgaver.
   */
  setProjectAllowList: subscribedOrgAdminProcedure
    .input(
      z.object({
        projectId: z.string().uuid(),
        activityTypeIds: z.array(z.string().uuid()).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const orgId = await requireOrgId(ctx);
      await assertOrgProject(ctx.db, orgId, input.projectId);
      const wanted = await assertActiveOrgActivityTypes(
        ctx.db,
        orgId,
        input.activityTypeIds,
      );
      await replaceProjectActivityTypes(ctx.db, [input.projectId], wanted);
      return { projectId: input.projectId, count: wanted.length };
    }),

  /** Ét klik: neutralt startsæt, når org'en ingen typer har. */
  createStarterSet: subscribedOrgAdminProcedure.mutation(async ({ ctx }) =>
    createStarterActivityTypes(
      ctx.db,
      await requireOrgId(ctx),
      ctx.session.user.id,
    ),
  ),
});
