import { TRPCError } from "@trpc/server";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/org-audit", () => ({
  auditDiff: () => ({}),
  pickAuditFields: () => ({}),
  logOrgAudit: async () => undefined,
}));

import {
  activityDroppedOnProjectChange,
  assertEntryActivityType,
  entryActivityViolation,
  listOrgActivityTypes,
  reorderActivityTypes,
  resolveActivityForCreate,
  resolveActivityForUpdate,
  updateActivityType,
} from "../service";

const ORG_A = "org-a";
const ORG_B = "org-b";

type Type = {
  id: string;
  organizationId: string;
  name: string;
  isArchived: boolean;
};

const ownType: Type = {
  id: "11111111-1111-4111-8111-111111111111",
  organizationId: ORG_A,
  name: "Bogføring",
  isArchived: false,
};
const otherOwnType: Type = {
  id: "22222222-2222-4222-8222-222222222222",
  organizationId: ORG_A,
  name: "Moms",
  isArchived: false,
};
const archivedType: Type = {
  id: "33333333-3333-4333-8333-333333333333",
  organizationId: ORG_A,
  name: "Gammel",
  isArchived: true,
};
const foreignType: Type = {
  id: "44444444-4444-4444-8444-444444444444",
  organizationId: ORG_B,
  name: "Bogføring",
  isArchived: false,
};
const ALL = [ownType, otherOwnType, archivedType, foreignType];

const render = (where: unknown) =>
  new PgDialect().sqlToQuery(where as SQL).params;

/**
 * Falsk db: findFirst slår op på id i ALLE orgs (som om where-betingelsen
 * blev ignoreret), så testen beviser, at servicen selv afviser en anden orgs
 * type. allowList er projektets tilladt-liste.
 */
function fakeDb(opts: { allowList?: string[]; lookupId?: string } = {}) {
  const update = vi.fn(() => ({
    set: () => ({ where: () => ({ returning: async () => [] }) }),
  }));
  const db = {
    query: {
      activityTypes: {
        findFirst: vi.fn(async ({ where }: { where: unknown }) => {
          const params = render(where);
          return ALL.find((t) => params.includes(t.id));
        }),
        findMany: vi.fn(async ({ where }: { where: unknown }) => {
          const params = render(where);
          return ALL.filter(
            (t) => params.includes(t.organizationId) && params.includes(t.id),
          ).map((t) => ({ id: t.id, organizationId: t.organizationId }));
        }),
      },
    },
    select: vi.fn(() => ({
      from: () => ({
        where: async () =>
          (opts.allowList ?? []).map((activityTypeId) => ({ activityTypeId })),
      }),
    })),
    update,
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  };
  return db;
}

describe("entryActivityViolation", () => {
  it("afviser en type fra en anden organisation", () => {
    expect(
      entryActivityViolation({
        type: foreignType,
        orgId: ORG_A,
        allowedIds: [],
      }),
    ).toBe("notInOrg");
  });

  it("afviser også en anden orgs type, når den er 'uændret'", () => {
    expect(
      entryActivityViolation({
        type: foreignType,
        orgId: ORG_A,
        allowedIds: [],
        unchanged: true,
      }),
    ).toBe("notInOrg");
  });

  it("afviser uden organisation", () => {
    expect(
      entryActivityViolation({ type: ownType, orgId: null, allowedIds: [] }),
    ).toBe("notInOrg");
  });

  it("afviser en arkiveret type som nyt valg, men lader en uændret stå", () => {
    expect(
      entryActivityViolation({
        type: archivedType,
        orgId: ORG_A,
        allowedIds: [],
      }),
    ).toBe("archived");
    expect(
      entryActivityViolation({
        type: archivedType,
        orgId: ORG_A,
        allowedIds: [],
        unchanged: true,
      }),
    ).toBeNull();
  });

  it("håndhæver projektets tilladt-liste", () => {
    expect(
      entryActivityViolation({
        type: ownType,
        orgId: ORG_A,
        allowedIds: [otherOwnType.id],
      }),
    ).toBe("notAllowed");
    expect(
      entryActivityViolation({
        type: ownType,
        orgId: ORG_A,
        allowedIds: [ownType.id, otherOwnType.id],
      }),
    ).toBeNull();
  });

  it("tom tilladt-liste = alle aktive typer", () => {
    expect(
      entryActivityViolation({ type: ownType, orgId: ORG_A, allowedIds: [] }),
    ).toBeNull();
  });
});

describe("resolveActivityForCreate", () => {
  it("dropper en ugyldig aktivitet kun med dropInvalid", async () => {
    const params = {
      orgId: ORG_A,
      activityTypeId: archivedType.id,
      projectId: null,
    };
    await expect(
      resolveActivityForCreate(fakeDb() as never, {
        ...params,
        dropInvalid: true,
      }),
    ).resolves.toBeNull();
    const err = await resolveActivityForCreate(fakeDb() as never, {
      ...params,
      dropInvalid: false,
    }).catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
  });

  it("dropper en anden orgs aktivitet ved dropInvalid", async () => {
    await expect(
      resolveActivityForCreate(fakeDb() as never, {
        orgId: ORG_A,
        activityTypeId: foreignType.id,
        projectId: null,
        dropInvalid: true,
      }),
    ).resolves.toBeNull();
  });

  it("sluger aldrig en databasefejl", async () => {
    const db = fakeDb();
    db.query.activityTypes.findFirst.mockRejectedValueOnce(
      new Error("DB_DOWN"),
    );
    await expect(
      resolveActivityForCreate(db as never, {
        orgId: ORG_A,
        activityTypeId: ownType.id,
        projectId: null,
        dropInvalid: true,
      }),
    ).rejects.toThrow("DB_DOWN");
  });
});

describe("activityDroppedOnProjectChange", () => {
  it("fjerner ukendte og ikke-tilladte, beholder arkiverede og tilladte", () => {
    expect(activityDroppedOnProjectChange(undefined, [])).toBe(true);
    expect(activityDroppedOnProjectChange(ownType, [otherOwnType.id])).toBe(
      true,
    );
    expect(activityDroppedOnProjectChange(ownType, [ownType.id])).toBe(false);
    expect(activityDroppedOnProjectChange(ownType, [])).toBe(false);
    expect(
      activityDroppedOnProjectChange(archivedType, [otherOwnType.id]),
    ).toBe(false);
  });
});

describe("assertEntryActivityType", () => {
  it("ingen aktivitet er altid gyldig og læser intet", async () => {
    const db = fakeDb();
    await assertEntryActivityType(db as never, {
      orgId: ORG_A,
      activityTypeId: null,
      projectId: "p1",
    });
    expect(db.query.activityTypes.findFirst).not.toHaveBeenCalled();
  });

  it("afviser en anden orgs aktivitet med NOT_FOUND", async () => {
    const err = await assertEntryActivityType(fakeDb() as never, {
      orgId: ORG_A,
      activityTypeId: foreignType.id,
      projectId: null,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("NOT_FOUND");
  });

  it("afviser en aktivitet, projektet ikke tillader", async () => {
    const err = await assertEntryActivityType(
      fakeDb({ allowList: [otherOwnType.id] }) as never,
      { orgId: ORG_A, activityTypeId: ownType.id, projectId: "p1" },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
  });

  it("godtager en tilladt aktivitet", async () => {
    await expect(
      assertEntryActivityType(fakeDb({ allowList: [ownType.id] }) as never, {
        orgId: ORG_A,
        activityTypeId: ownType.id,
        projectId: "p1",
      }),
    ).resolves.toBeUndefined();
  });

  it("godtager en aktivitet på tid uden projekt", async () => {
    await expect(
      assertEntryActivityType(fakeDb() as never, {
        orgId: ORG_A,
        activityTypeId: ownType.id,
        projectId: null,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("resolveActivityForUpdate", () => {
  const existing = { activityTypeId: ownType.id, projectId: "p1" };

  it("udeladt og samme projekt: kolonnen røres ikke", async () => {
    await expect(
      resolveActivityForUpdate(fakeDb() as never, {
        orgId: ORG_A,
        existing,
        requested: undefined,
        projectId: "p1",
      }),
    ).resolves.toBeUndefined();
  });

  it("projektskift til et projekt, der ikke tillader aktiviteten: fjernes", async () => {
    await expect(
      resolveActivityForUpdate(
        fakeDb({ allowList: [otherOwnType.id] }) as never,
        { orgId: ORG_A, existing, requested: undefined, projectId: "p2" },
      ),
    ).resolves.toBeNull();
  });

  it("projektskift til et projekt uden liste: beholdes", async () => {
    await expect(
      resolveActivityForUpdate(fakeDb() as never, {
        orgId: ORG_A,
        existing,
        requested: undefined,
        projectId: "p2",
      }),
    ).resolves.toBeUndefined();
  });

  it("null fjerner aktiviteten", async () => {
    await expect(
      resolveActivityForUpdate(fakeDb() as never, {
        orgId: ORG_A,
        existing,
        requested: null,
        projectId: "p1",
      }),
    ).resolves.toBeNull();
  });

  it("en uændret, siden arkiveret aktivitet godtages", async () => {
    await expect(
      resolveActivityForUpdate(fakeDb() as never, {
        orgId: ORG_A,
        existing: { activityTypeId: archivedType.id, projectId: "p1" },
        requested: archivedType.id,
        projectId: "p1",
      }),
    ).resolves.toBe(archivedType.id);
  });

  it("afviser at skifte til en anden orgs aktivitet", async () => {
    const err = await resolveActivityForUpdate(fakeDb() as never, {
      orgId: ORG_A,
      existing,
      requested: foreignType.id,
      projectId: "p1",
    }).catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("NOT_FOUND");
  });
});

describe("org-scoping af administrationen", () => {
  it("listen filtrerer på organisationen", async () => {
    const findMany = vi.fn(async () => []);
    await listOrgActivityTypes(
      { query: { activityTypes: { findMany } } } as never,
      ORG_A,
    );
    const [[{ where }]] = findMany.mock.calls as unknown as [
      [{ where: unknown }],
    ];
    const params = render(where);
    expect(params).toContain(ORG_A);
    expect(params).not.toContain(ORG_B);
  });

  it("kan ikke rette en anden orgs type", async () => {
    const db = fakeDb();
    const err = await updateActivityType(db as never, ORG_A, "user-a", {
      id: foreignType.id,
      name: "Overtaget",
    }).catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("NOT_FOUND");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("kan ikke flytte en anden orgs type i rækkefølgen", async () => {
    const db = fakeDb();
    const err = await reorderActivityTypes(db as never, ORG_A, [
      ownType.id,
      foreignType.id,
    ]).catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("flytter egne typer", async () => {
    const db = fakeDb();
    await expect(
      reorderActivityTypes(db as never, ORG_A, [otherOwnType.id, ownType.id]),
    ).resolves.toEqual({ count: 2 });
    expect(db.update).toHaveBeenCalledTimes(2);
  });
});
