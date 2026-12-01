/**
 * Aktivitetstypen på tidsposter (#1418) er koblet ind i time-routeren:
 * create afviser en ugyldig aktivitet fra UI/REST/MCP, men dropper den ved
 * timer-stop og afspilning fra offline-køen; update og masseflytning fjerner
 * en aktivitet, det nye projekt ikke tillader.
 */
import { TRPCError } from "@trpc/server";
import { getTableName } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/email/engagement", () => ({ sendFirstTimeEntryEmail: vi.fn() }));
vi.mock("@/lib/email/prepaid", () => ({ sendLowBalanceAlert: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
  setTag: vi.fn(),
  startSpan: vi.fn((_opts: unknown, fn: () => unknown) => fn()),
  captureException: vi.fn(),
  withScope: vi.fn((_: unknown, fn: (s: unknown) => unknown) => fn({})),
}));
vi.mock("@/lib/enterprise/edit-guard", () => ({
  assertEntryEditable: vi.fn(),
}));
// Første skridt i create efter aktivitetstjekket, der ser aktiviteten:
// stopper kaldet her og afslører, hvad routeren besluttede.
vi.mock("@/lib/time/default-billable", () => ({
  resolveDefaultBillable: vi.fn(),
}));

import { resolveDefaultBillable } from "@/lib/time/default-billable";
import {
  BL_ENTRY_ID,
  BL_PROJECT_ID,
  entryRow,
  makeTimeCaller,
  makeTimeDb,
} from "@/test/billed-entry-mocks";

const ORG = "bl-org";
const ACTIVITY = "55555555-5555-4555-8555-555555555555";
const OTHER_ACTIVITY = "66666666-6666-4666-8666-666666666666";
const NEW_PROJECT = "77777777-7777-4777-8777-777777777777";

class ReachedBillable extends Error {
  constructor(readonly activityTypeId: unknown) {
    super("REACHED_BILLABLE");
  }
}

/** Aktiviteten create nåede frem med (tRPC pakker fejlen ind som `cause`). */
function reachedWith(err: unknown): unknown {
  const cause = err instanceof TRPCError ? err.cause : err;
  if (!(cause instanceof ReachedBillable)) {
    throw new Error(`create stoppede før aktiviteten blev brugt: ${err}`);
  }
  return cause.activityTypeId;
}

const billable = vi.mocked(resolveDefaultBillable);

interface Setup {
  activity?: { isArchived?: boolean; organizationId?: string } | null;
  allowList?: string[];
  entry?: Record<string, unknown>;
}

function setup({ activity = {}, allowList = [], entry = {} }: Setup = {}) {
  const existing = entryRow({
    isBilled: false,
    invoiceId: null,
    organizationId: ORG,
    activityTypeId: ACTIVITY,
    ...entry,
  });
  const { db, sets } = makeTimeDb([existing]);
  const q = db.query as Record<string, unknown>;
  q.projects = {
    findFirst: async () => ({
      id: NEW_PROJECT,
      clientId: null,
      name: "Projekt",
      organizationId: ORG,
    }),
    findMany: async () => [],
  };
  q.activityTypes = {
    findFirst: async () =>
      activity === null
        ? undefined
        : {
            id: ACTIVITY,
            organizationId: ORG,
            isArchived: false,
            ...activity,
          },
    findMany: async () => [],
  };
  // update/bulk finder posten; create slår ikke op på id (ingen dedup-nøgle)
  q.timeEntries = {
    findFirst: async () => existing,
    findMany: async () => [existing],
  };
  const select = vi.fn(() => {
    let table = "";
    const chain = {
      from(t: Parameters<typeof getTableName>[0]) {
        table = getTableName(t);
        return chain;
      },
      where: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      // biome-ignore lint/suspicious/noThenProperty: drizzle-builder er thenable
      then(resolve: (rows: unknown[]) => unknown) {
        return resolve(
          table === "project_activity_types"
            ? allowList.map((activityTypeId) => ({ activityTypeId }))
            : [],
        );
      },
    };
    return chain;
  });
  Object.assign(db, { select });
  db.transaction = vi.fn(async (fn: (tx: unknown) => unknown) =>
    fn(db),
  ) as never;
  return { db, sets };
}

const createInput = {
  projectId: BL_PROJECT_ID,
  description: "Bogføring",
  hours: 1,
  date: "2026-09-15",
  activityTypeId: ACTIVITY,
};

async function create(
  db: unknown,
  extra: Record<string, unknown> = {},
): Promise<unknown> {
  return makeTimeCaller(db)
    .time.create({ ...createInput, ...extra } as never)
    .catch((e: unknown) => e);
}

beforeEach(() => {
  billable.mockReset();
  billable.mockImplementation(async (_db, input) => {
    throw new ReachedBillable(
      (input as { activityTypeId?: unknown }).activityTypeId,
    );
  });
});

describe("time.create validerer aktiviteten (#1418)", () => {
  it("gemmer en gyldig aktivitet", async () => {
    const err = await create(setup().db);
    expect(reachedWith(err)).toBe(ACTIVITY);
  });

  it("afviser en arkiveret aktivitet fra et almindeligt kald", async () => {
    const err = await create(setup({ activity: { isArchived: true } }).db);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
    expect(billable).not.toHaveBeenCalled();
  });

  it("afviser en aktivitet projektet ikke tillader", async () => {
    const err = await create(setup({ allowList: [OTHER_ACTIVITY] }).db);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
  });

  it("afviser en anden organisations aktivitet", async () => {
    const err = await create(
      setup({ activity: { organizationId: "anden-org" } }).db,
    );
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("NOT_FOUND");
  });

  it("et timer-stop gemmes uden aktiviteten i stedet for at blive afvist", async () => {
    const err = await create(setup({ activity: { isArchived: true } }).db, {
      fromTimer: true,
      startTime: "2026-09-15T08:00:00.000Z",
      endTime: "2026-09-15T09:00:00.000Z",
    });
    expect(reachedWith(err)).toBeNull();
  });

  it("en afspilning fra offline-køen gemmes uden aktiviteten", async () => {
    const err = await create(setup({ allowList: [OTHER_ACTIVITY] }).db, {
      offlineReplay: true,
    });
    expect(reachedWith(err)).toBeNull();
  });

  it("et timer-stop sluger ikke en databasefejl", async () => {
    const { db } = setup();
    (db.query as Record<string, unknown>).activityTypes = {
      findFirst: async () => {
        throw new Error("DB_DOWN");
      },
    };
    const err = await create(db, {
      fromTimer: true,
      startTime: "2026-09-15T08:00:00.000Z",
      endTime: "2026-09-15T09:00:00.000Z",
    });
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("DB_DOWN");
    expect(billable).not.toHaveBeenCalled();
  });
});

describe("time.update og projektskift (#1418)", () => {
  function updateTo(db: unknown, data: Record<string, unknown> = {}) {
    return makeTimeCaller(db).time.update({
      id: BL_ENTRY_ID,
      data: {
        projectId: NEW_PROJECT,
        description: "Arbejde",
        hours: 2,
        date: "2026-09-15",
        ...data,
      },
    } as never);
  }

  function activityWrites(sets: Record<string, unknown>[]) {
    return sets
      .filter((s) => "activityTypeId" in s)
      .map((s) => s.activityTypeId);
  }

  it("fjerner en aktivitet, det nye projekt ikke tillader", async () => {
    const { db, sets } = setup({ allowList: [OTHER_ACTIVITY] });
    await updateTo(db);
    expect(activityWrites(sets)).toEqual([null]);
  });

  it("beholder en aktivitet, det nye projekt tillader", async () => {
    const { db, sets } = setup({ allowList: [ACTIVITY] });
    await updateTo(db);
    expect(activityWrites(sets)).toEqual([]);
  });

  it("beholder en arkiveret aktivitet ved projektskift", async () => {
    const { db, sets } = setup({
      activity: { isArchived: true },
      allowList: [OTHER_ACTIVITY],
    });
    await updateTo(db);
    expect(activityWrites(sets)).toEqual([]);
  });

  it("afviser et eksplicit valg, det nye projekt ikke tillader", async () => {
    const { db, sets } = setup({ allowList: [OTHER_ACTIVITY] });
    const err = await updateTo(db, { activityTypeId: ACTIVITY }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
    expect(activityWrites(sets)).toEqual([]);
  });
});

describe("time.bulkMoveToProject (#1418)", () => {
  it("fjerner aktiviteter, målprojektet ikke tillader", async () => {
    const { db, sets } = setup({ allowList: [OTHER_ACTIVITY] });
    (db.query as Record<string, unknown>).timeEntries = {
      findFirst: async () => undefined,
      findMany: async () => [
        entryRow({
          isBilled: false,
          invoiceId: null,
          organizationId: ORG,
          activityTypeId: ACTIVITY,
        }),
      ],
    };
    await makeTimeCaller(db).time.bulkMoveToProject({
      ids: [BL_ENTRY_ID],
      projectId: NEW_PROJECT,
    });
    expect(sets).toContainEqual({ activityTypeId: null });
  });

  it("rører ikke aktiviteter, målprojektet tillader", async () => {
    const { db, sets } = setup({ allowList: [ACTIVITY] });
    (db.query as Record<string, unknown>).timeEntries = {
      findFirst: async () => undefined,
      findMany: async () => [
        entryRow({
          isBilled: false,
          invoiceId: null,
          organizationId: ORG,
          activityTypeId: ACTIVITY,
        }),
      ],
    };
    await makeTimeCaller(db).time.bulkMoveToProject({
      ids: [BL_ENTRY_ID],
      projectId: NEW_PROJECT,
    });
    expect(sets.some((s) => "activityTypeId" in s)).toBe(false);
  });
});
