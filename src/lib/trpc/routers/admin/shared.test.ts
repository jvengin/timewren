import { beforeEach, describe, expect, it } from "vitest";
import {
  isThrottledView,
  resetViewThrottle,
  VIEW_LOG_WINDOW_MS,
} from "./shared";

describe("isThrottledView", () => {
  beforeEach(() => resetViewThrottle());

  it("logs the first view and skips repeats inside the window", () => {
    const t0 = 1_000_000;
    expect(isThrottledView("a1", "view_system_stats", null, t0)).toBe(false);
    expect(isThrottledView("a1", "view_system_stats", null, t0 + 30_000)).toBe(
      true,
    );
  });

  it("logs the view again after the window", () => {
    const t0 = 1_000_000;
    isThrottledView("a1", "view_cron_job_logs", null, t0);
    expect(
      isThrottledView(
        "a1",
        "view_cron_job_logs",
        null,
        t0 + VIEW_LOG_WINDOW_MS,
      ),
    ).toBe(false);
  });

  it("keeps admins, actions and targets apart", () => {
    const t0 = 1_000_000;
    isThrottledView("a1", "view_user_billing", "u1", t0);
    expect(isThrottledView("a2", "view_user_billing", "u1", t0)).toBe(false);
    expect(isThrottledView("a1", "view_user_billing", "u2", t0)).toBe(false);
    expect(isThrottledView("a1", "view_user_notes", "u1", t0)).toBe(false);
    expect(isThrottledView("a1", "list_users", null, t0)).toBe(false);
    expect(isThrottledView("a1", "list_users", null, t0 + 1)).toBe(true);
  });

  it("never throttles changes", () => {
    const t0 = 1_000_000;
    for (const action of ["flag_user", "delete_user", "support_reply"]) {
      expect(isThrottledView("a1", action, "u1", t0)).toBe(false);
      expect(isThrottledView("a1", action, "u1", t0 + 1)).toBe(false);
    }
  });
});
