import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { st, tr } from "@/i18n/server-text";
import {
  archiveActivityType,
  assertActiveOrgActivityTypes,
  createActivityType,
  reorderActivityTypes,
  replaceProjectActivityTypes,
  updateActivityType,
} from "@/lib/activity-types/service";
import type { db as dbClient } from "@/lib/db";
import { activityTypes, projectActivityTypes, projects } from "@/lib/db/schema";
import { ensureDefaultActivityTypes } from "@/lib/enterprise/activity-types";
import { logOrgAudit } from "@/lib/org-audit";
import { router } from "../../trpc";
import {
  orgAdminProcedure,
  organizationProcedure,
  orgManagerProcedure,
} from "./middleware";

/**
 * Aktivitetstyper (#459) — org'ens aktiviteter (undervisning/forberedelse/
 * møder/administration) som dimension på tidsregistreringer, og tilladt-
 * listen pr. projekt. Alt scoped på ctx.orgId.
 */

const colorString = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, { error: () => st("zod.invalidColor") });
const payrollCodeString = z.string().trim().max(50).nullable();

async function assertOrgProject(
  db: typeof dbClient,
  orgId: string,
  projectId: string,
) {
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.organizationId, orgId)),
    columns: { id: true },
  });
  if (!project) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: await tr("serverErrors", "enterprise.projectNotInOrg"),
    });
  }
  return project;
}

export const enterpriseActivityTypesRouter = router({
  /**
   * listActivityTypes — org'ens aktivitetstyper i rækkefølge. Orgs med
   * enterprise-modulet og 0 typer får standardsættet ved første visning
   * (samme mønster som fraværstyper, #435).
   */
  listActivityTypes: organizationProcedure
    .input(z.object({ includeArchived: z.boolean().default(false) }).optional())
    .query(async ({ ctx, input }) => {
      const includeArchived = input?.includeArchived ?? false;
      const where = includeArchived
        ? eq(activityTypes.organizationId, ctx.orgId)
        : and(
            eq(activityTypes.organizationId, ctx.orgId),
            eq(activityTypes.isArchived, false),
          );
      const orderBy = [asc(activityTypes.sortOrder), asc(activityTypes.name)];
      const types = await ctx.db.query.activityTypes.findMany({
        where,
        orderBy,
      });
      if (types.length > 0 || !ctx.modules.isEnabled("enterprise")) {
        return types;
      }
      // Lazy seed — kun når org'en slet ingen typer har (heller ikke arkiverede)
      const any = await ctx.db.query.activityTypes.findFirst({
        where: eq(activityTypes.organizationId, ctx.orgId),
        columns: { id: true },
      });
      if (any) return types;
      await ensureDefaultActivityTypes(ctx.db, ctx.orgId);
      return ctx.db.query.activityTypes.findMany({ where, orderBy });
    }),

  /** createActivityType — ny aktivitetstype (admin/owner). Lægges sidst. */
  createActivityType: orgAdminProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(255),
        color: colorString.default("#6366f1"),
        payrollCode: payrollCodeString.optional(),
        isDefault: z.boolean().default(false),
        // Fakturerbarhed for nye poster (#704): null = arv
        defaultBillable: z.boolean().nullable().default(null),
      }),
    )
    .mutation(({ ctx, input }) =>
      createActivityType(ctx.db, ctx.orgId, ctx.session.user.id, input),
    ),

  /** updateActivityType — navn/farve/lønart/standard/arkiveret/fakturerbar. */
  updateActivityType: orgAdminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(255).optional(),
        color: colorString.optional(),
        payrollCode: payrollCodeString.optional(),
        isDefault: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        defaultBillable: z.boolean().nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      updateActivityType(ctx.db, ctx.orgId, ctx.session.user.id, input),
    ),

  /**
   * archiveActivityType — arkivér (aldrig slet: poster peger på typen og
   * skal stadig kunne rapporteres). Fjernes samtidig fra projekternes
   * tilladt-lister, så den ikke dukker op som standardrække.
   */
  archiveActivityType: orgAdminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) =>
      archiveActivityType(ctx.db, ctx.orgId, ctx.session.user.id, input.id),
    ),

  /** reorderActivityTypes — ny rækkefølge (alle org'ens ikke-arkiverede id'er). */
  reorderActivityTypes: orgAdminProcedure
    .input(z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }))
    .mutation(({ ctx, input }) =>
      reorderActivityTypes(ctx.db, ctx.orgId, input.ids),
    ),

  /** listProjectActivityTypes — tilladte aktiviteter på et projekt (tom = alle). */
  listProjectActivityTypes: orgManagerProcedure
    .input(z.object({ projectId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await assertOrgProject(ctx.db, ctx.orgId, input.projectId);
      const rows = await ctx.db
        .select({ activityTypeId: projectActivityTypes.activityTypeId })
        .from(projectActivityTypes)
        .where(eq(projectActivityTypes.projectId, input.projectId));
      return {
        projectId: input.projectId,
        activityTypeIds: rows.map((r) => r.activityTypeId),
      };
    }),

  /**
   * setProjectActivityTypes — erstat projektets tilladt-liste atomisk.
   * Tom liste = alle org'ens aktive aktivitetstyper er tilladt.
   */
  setProjectActivityTypes: orgAdminProcedure
    .input(
      z.object({
        projectId: z.string().uuid(),
        activityTypeIds: z.array(z.string().uuid()).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertOrgProject(ctx.db, ctx.orgId, input.projectId);
      const wanted = await assertActiveOrgActivityTypes(
        ctx.db,
        ctx.orgId,
        input.activityTypeIds,
      );
      await replaceProjectActivityTypes(ctx.db, [input.projectId], wanted);
      return { projectId: input.projectId, count: wanted.length };
    }),

  /**
   * setProjectActivityTypesBulk (#475) — samme tilladt-liste på flere
   * projekter ad gangen (admin-guide på projektlisten). Tom liste = alle.
   */
  setProjectActivityTypesBulk: orgAdminProcedure
    .input(
      z.object({
        projectIds: z.array(z.string().uuid()).min(1).max(200),
        activityTypeIds: z.array(z.string().uuid()).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const projectIds = Array.from(new Set(input.projectIds));
      const own = await ctx.db.query.projects.findMany({
        where: and(
          eq(projects.organizationId, ctx.orgId),
          inArray(projects.id, projectIds),
        ),
        columns: { id: true },
      });
      if (own.length !== projectIds.length) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: await tr("serverErrors", "enterprise.projectsNotInOrg"),
        });
      }
      const wanted = await assertActiveOrgActivityTypes(
        ctx.db,
        ctx.orgId,
        input.activityTypeIds,
      );
      await replaceProjectActivityTypes(ctx.db, projectIds, wanted);
      await logOrgAudit(
        ctx.db,
        ctx.orgId,
        ctx.session.user.id,
        "activity_type_updated",
        {
          metadata: {
            reason: "project_activity_types_bulk",
            projectIds,
            activityTypeIds: wanted,
          },
        },
      );
      return { projects: projectIds.length, count: wanted.length };
    }),
});
