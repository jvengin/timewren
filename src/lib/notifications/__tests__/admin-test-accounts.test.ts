import { afterEach, describe, expect, it, vi } from "vitest";

// Test accounts (security probes, e2e, smoke tests) must not announce
// themselves to the admin by mail or Discord.
const h = vi.hoisted(() => ({
  findMany: vi.fn(async () => [
    { id: "notification_email", value: "admin@firma.dk" },
  ]),
  sendAdminNotificationEmail: vi.fn(async () => {}),
}));
vi.mock("@/lib/db", () => ({
  db: { query: { adminSettings: { findMany: h.findMany } } },
}));
vi.mock("@/lib/email/admin-notifications", () => ({
  sendAdminNotificationEmail: h.sendAdminNotificationEmail,
}));
vi.mock("@/lib/email/recipient-locale", () => ({
  getRecipientLocale: vi.fn(async () => "da"),
}));

import { notifyAdmin } from "@/lib/notifications/admin";

afterEach(() => {
  vi.clearAllMocks();
});

describe("notifyAdmin and test accounts", () => {
  it.each([
    "probe+8f3k2@example.com",
    "idor@mail-test.example",
    "test+42@firma.dk",
  ])("stays quiet for %s", async (userEmail) => {
    await notifyAdmin("signup", { userName: "Probe", userEmail });
    expect(h.findMany).not.toHaveBeenCalled();
    expect(h.sendAdminNotificationEmail).not.toHaveBeenCalled();
  });

  it("still passes on a beta signup from a real test@ address", async () => {
    await notifyAdmin("beta_tester_signup", {
      userName: "Kunde",
      userEmail: "test@firma.dk",
    });
    expect(h.sendAdminNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("drops a beta signup from a reserved test domain", async () => {
    await notifyAdmin("beta_tester_signup", {
      userName: "Probe",
      userEmail: "probe@example.com",
    });
    expect(h.sendAdminNotificationEmail).not.toHaveBeenCalled();
  });

  it("still announces a real signup", async () => {
    await notifyAdmin("signup", {
      userName: "Kunde",
      userEmail: "kunde@firma.dk",
    });
    expect(h.sendAdminNotificationEmail).toHaveBeenCalledTimes(1);
  });
});
