import { describe, expect, it } from "vitest";
import { emailStatusGroup, summarizeEmailStatuses } from "./email-health";

describe("emailStatusGroup", () => {
  it("maps Resend statuses to the admin buckets", () => {
    expect(emailStatusGroup("sent")).toBe("sent");
    expect(emailStatusGroup("delivery_delayed")).toBe("sent");
    expect(emailStatusGroup("delivered")).toBe("delivered");
    expect(emailStatusGroup("opened")).toBe("delivered");
    expect(emailStatusGroup("clicked")).toBe("delivered");
    expect(emailStatusGroup("bounced")).toBe("bounced");
    expect(emailStatusGroup("complained")).toBe("failed");
    expect(emailStatusGroup("failed")).toBe("failed");
  });

  it("treats unknown or missing statuses as sent", () => {
    expect(emailStatusGroup("something_new")).toBe("sent");
    expect(emailStatusGroup(null)).toBe("sent");
  });
});

describe("summarizeEmailStatuses", () => {
  it("adds up counts per bucket", () => {
    expect(
      summarizeEmailStatuses([
        { status: "delivered", count: 5 },
        { status: "opened", count: "3" },
        { status: "bounced", count: 2 },
        { status: "complained", count: 1 },
        { status: "sent", count: 4 },
      ]),
    ).toEqual({ sent: 4, delivered: 8, bounced: 2, failed: 1 });
  });
});
