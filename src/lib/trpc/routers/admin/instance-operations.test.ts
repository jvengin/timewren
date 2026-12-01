import { afterEach, describe, expect, it, vi } from "vitest";
import { router } from "../../trpc";
import { adminFeaturesRouter } from "./features";

const { send, logAdminAction } = vi.hoisted(() => ({
  send: vi.fn(),
  logAdminAction: vi.fn(),
}));

vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: async () => null,
}));
vi.mock("./shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./shared")>()),
  logAdminAction,
}));
vi.mock("@/lib/resend", () => ({
  DEFAULT_FROM_EMAIL: "Sender <sender@timewren.com>",
  resend: { emails: { send } },
}));

const app = router({ admin: adminFeaturesRouter });
type Context = Parameters<typeof app.createCaller>[0];

function setup(role: string) {
  const findFirst = vi.fn().mockResolvedValue({ role });
  const settings = vi.fn().mockResolvedValue({ value: "off" });
  const onConflictDoUpdate = vi.fn();
  const values = vi.fn(() => ({ onConflictDoUpdate }));
  const insert = vi.fn(() => ({ values }));
  const caller = app.createCaller({
    db: {
      query: { users: { findFirst }, adminSettings: { findFirst: settings } },
      insert,
    },
    session: {
      user: { id: "staff", role: "admin", email: "admin@timewren.com" },
    },
    headers: new Headers({ "accept-language": "en" }),
  } as unknown as Context).admin;
  return { caller, findFirst, settings, insert, values };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("admin instance operations", () => {
  it("rejects supporters for all new operations before accessing settings or mail", async () => {
    const { caller, findFirst, settings, insert } = setup("supporter");
    await expect(caller.getInstanceOperations()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      caller.setInstanceUpdateCheck({ enabled: false }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.sendInstanceTestMail()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(findFirst).toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("uses the signed-in account as the only recipient even with a supplied recipient field", async () => {
    vi.stubEnv("MAIL_TRANSPORT", "smtp");
    vi.stubEnv("DEMO_MODE", undefined);
    send.mockResolvedValue({ data: { id: "sent" }, error: null });
    const { caller } = setup("admin");
    const call = caller.sendInstanceTestMail as (
      input: unknown,
    ) => Promise<unknown>;
    await expect(call({ to: "other@timewren.com" })).resolves.toEqual({
      sent: true,
    });
    const payload = send.mock.calls[0][0];
    expect(payload.to).toBe("admin@timewren.com");
    expect(payload).not.toHaveProperty("cc");
    expect(payload).not.toHaveProperty("bcc");
    expect(payload.html).toContain("prefers-color-scheme");
    expect(payload.text).toContain("test");
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    const [, adminId, action, targetUserId, details] =
      logAdminAction.mock.calls[0];
    expect([adminId, action, targetUserId, details]).toEqual([
      "staff",
      "send_instance_test_mail",
      null,
      null,
    ]);
    expect(JSON.stringify(logAdminAction.mock.calls[0])).not.toContain(
      "admin@timewren.com",
    );
  });

  it("persists the Settings opt-out and applies it without a release request", async () => {
    vi.stubEnv("UPDATE_CHECK", undefined);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const { caller, values } = setup("admin");
    await expect(
      caller.setInstanceUpdateCheck({ enabled: false }),
    ).resolves.toEqual({ enabled: false });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ id: "update_check", value: "off" }),
    );
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.anything(),
      "staff",
      "set_update_check",
      null,
      { enabled: false },
      expect.any(Headers),
    );
    await expect(caller.getInstanceOperations()).resolves.toMatchObject({
      update: { enabled: false, locked: false, latest: null },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("enforces the environment override even for an administrator", async () => {
    vi.stubEnv("UPDATE_CHECK", "off");
    const { caller, settings, insert } = setup("admin");
    settings.mockResolvedValue({ value: "on" });
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      caller.setInstanceUpdateCheck({ enabled: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.getInstanceOperations()).resolves.toMatchObject({
      update: { enabled: false, locked: true, latest: null },
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
