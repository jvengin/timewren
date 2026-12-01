import { expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: async () => null,
  resolveRequestedOrgId: async () => null,
}));

import { bannedDomains, bannedEmailDomains } from "@/lib/db/schema";
import { router } from "../../trpc";
import { adminModerationRouter } from "../admin/moderation";

const testRouter = router({ admin: adminModerationRouter });

it.each(["supporter", "user"])(
  "denies domain administration to %s",
  async (role) => {
    const caller = testRouter.createCaller({
      session: { user: { id: "staff", role: "admin" } } as never,
      db: { query: { users: { findFirst: async () => ({ role }) } } } as never,
      headers: null,
    });
    await expect(caller.admin.listBannedDomains({})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.admin.unbanEmailDomain({ domain: "example.test" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  },
);

it("unbans both signup paths and records the normalized domain in the transaction", async () => {
  const where = vi.fn();
  const remove = vi.fn(() => ({ where }));
  const values = vi.fn();
  const transaction = vi.fn(async (run) =>
    run({ delete: remove, insert: () => ({ values }) }),
  );
  const caller = testRouter.createCaller({
    session: { user: { id: "staff" } } as never,
    db: {
      query: { users: { findFirst: async () => ({ role: "admin" }) } },
      transaction,
    } as never,
    headers: null,
  });
  await expect(
    caller.admin.unbanEmailDomain({ domain: " Example.TEST " }),
  ).resolves.toMatchObject({ domain: "example.test" });
  expect(remove.mock.calls).toEqual([[bannedEmailDomains], [bannedDomains]]);
  expect(where).toHaveBeenCalledTimes(2);
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "unban_email_domain",
      details: { domain: "example.test" },
    }),
  );
});
