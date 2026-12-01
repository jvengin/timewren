import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: async () => null,
  resolveRequestedOrgId: async () => null,
}));
vi.mock("@/lib/auth", () => ({ authForBrand: vi.fn() }));
vi.mock("@/lib/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/resend")>()),
  resend: { emails: { send: vi.fn() } },
}));

import { resend } from "@/lib/resend";
import { router } from "../../trpc";
import { adminUsersRouter } from "../admin/users";

const testRouter = router({ admin: adminUsersRouter });
const send = vi.mocked(resend.emails.send);
const recipient = {
  id: "first",
  email: "first@example.test",
  name: "Ada",
  company: "Example",
  brand: "timetrack",
};

function context(
  targets: Array<
    Omit<typeof recipient, "company"> & { company: string | null }
  >,
) {
  const audit = vi.fn();
  const select = vi.fn(() => ({
    from: () => ({
      leftJoin: () => ({ where: async () => targets }),
    }),
  }));
  const caller = testRouter.createCaller({
    session: { user: { id: "staff" } } as never,
    db: {
      query: {
        users: { findFirst: async () => ({ role: "admin", name: "Agent" }) },
      },
      select,
      insert: () => ({ values: audit }),
    } as never,
    headers: null,
  });
  return { caller, audit, select };
}

beforeEach(() => {
  send.mockReset();
});

it("validates both template fields even when no recipient matches", async () => {
  const { caller, select } = context([]);
  await expect(
    caller.admin.bulkEmail({
      userIds: ["missing"],
      subject: "{ticket_subject} {first.name}",
      body: "{constructor} {first.name}",
    }),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringContaining(
      "{ticket_subject}, {first.name}, {constructor}",
    ),
  });
  expect(select).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("rejects a batch before sending when a personalized subject is blank", async () => {
  const { caller } = context([
    recipient,
    { ...recipient, id: "second", company: null },
  ]);
  await expect(
    caller.admin.bulkEmail({
      userIds: ["first", "second"],
      subject: "{company}",
      body: "Hi {name}",
    }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(send).not.toHaveBeenCalled();
});

it("counts a returned transport error as failed in the response and audit", async () => {
  const { caller, audit } = context([recipient]);
  send.mockResolvedValue({
    data: null,
    error: { name: "validation_error", message: "Rejected", statusCode: 422 },
    headers: null,
  });
  const result = { sent: 0, failed: 1, total: 1 };
  await expect(
    caller.admin.bulkEmail({
      userIds: ["first"],
      subject: "Hi {name}",
      body: "From {agent_name}",
    }),
  ).resolves.toEqual(result);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ subject: "Hi Ada", html: "From Agent" }),
  );
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "bulk_email",
      details: expect.objectContaining(result),
    }),
  );
});
