/**
 * admin.getUserHealthScores (#1370) runs the real tRPC middleware: the batch
 * endpoint is for supporters and admins only, like the per-user score it
 * replaced. A plain user (or a stale session role) gets FORBIDDEN before any
 * score is loaded.
 */
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
  setTag: vi.fn(),
  startSpan: vi.fn((_opts: unknown, fn: () => unknown) => fn()),
  captureException: vi.fn(),
  withScope: vi.fn((_: unknown, fn: (s: unknown) => unknown) => fn({})),
}));
vi.mock("@/lib/auth", () => ({ authForBrand: vi.fn() }));
vi.mock("@/lib/resend", () => ({ resend: {}, PERSONAL_FROM_EMAIL: "" }));

const loadHealthScoreInputs = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/health-score", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/health-score")>()),
  loadHealthScoreInputs,
}));

import { adminUsersRouter } from "./users";

/** Only what isAuthed and the role check read on the way in. */
function makeDb(role: string | null) {
  return {
    query: {
      users: { findFirst: async () => (role ? { role } : undefined) },
      sessions: { findFirst: async () => ({ activeOrganizationId: "org-1" }) },
      members: {
        findFirst: async () => ({
          id: "m-1",
          role: "owner",
          organizationId: "org-1",
        }),
      },
      organizationModules: { findMany: async () => [] },
    },
  } as never;
}

function call(role: string | null, sessionRole = role) {
  return adminUsersRouter
    .createCaller({
      session: {
        user: { id: "caller-1", email: "c@test.local", role: sessionRole },
        activeOrganizationId: "org-1",
      },
      db: makeDb(role),
      headers: null,
    } as never)
    .getUserHealthScores({ userIds: ["target-1"] });
}

describe("admin.getUserHealthScores access", () => {
  beforeEach(() => {
    loadHealthScoreInputs.mockReset();
    loadHealthScoreInputs.mockResolvedValue(new Map());
  });

  it.each(["supporter", "admin"])("lets a %s read the scores", async (role) => {
    await expect(call(role)).resolves.toEqual([]);
    expect(loadHealthScoreInputs).toHaveBeenCalledTimes(1);
  });

  it("rejects a plain user without loading anything", async () => {
    const err = await call("user").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("FORBIDDEN");
    expect(loadHealthScoreInputs).not.toHaveBeenCalled();
  });

  it("checks the role in the database, not the session", async () => {
    const err = await call("user", "admin").catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("FORBIDDEN");
    expect(loadHealthScoreInputs).not.toHaveBeenCalled();
  });

  it("rejects a caller without a session", async () => {
    const err = await adminUsersRouter
      .createCaller({ session: null, db: makeDb(null), headers: null } as never)
      .getUserHealthScores({ userIds: [] })
      .catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("UNAUTHORIZED");
  });
});
