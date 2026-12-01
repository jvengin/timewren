import { describe, expect, it } from "vitest";
import { bouncesNeedAttention, classifyStatusNow } from "./status-now";

const healthy = {
  silent: 0,
  failedCrons: 0,
  partialCrons: 0,
  bounces: 0,
  sentMails: 100,
  complaints: 0,
  failedWebhooks: 0,
  reviewWebhooks: 0,
  findings: 0,
  criticalFindings: 0,
  electric: "healthy",
  staleDesktop: 0,
  recentDesktop: 1,
} as const;

describe("classifyStatusNow", () => {
  it("ignores inapplicable signals", () => {
    const status = classifyStatusNow({
      ...healthy,
      electric: "off",
      recentDesktop: 0,
    });
    expect(status.overall).toBe("green");
    expect(status.signals.desktop).toBe("off");
  });

  it.each([
    "silent",
    "failedCrons",
    "complaints",
    "failedWebhooks",
    "criticalFindings",
  ] as const)("makes one %s red even when other signals are green", (signal) =>
    expect(classifyStatusNow({ ...healthy, [signal]: 1 }).overall).toBe("red"),
  );

  it.each(["partialCrons", "reviewWebhooks", "findings"] as const)(
    "makes one %s amber",
    (signal) =>
      expect(classifyStatusNow({ ...healthy, [signal]: 1 }).overall).toBe(
        "amber",
      ),
  );

  it("keeps the overall status green when one bounce arrives", () => {
    const status = classifyStatusNow({ ...healthy, bounces: 1, sentMails: 2 });
    expect(status.signals.mail).toBe("green");
    expect(status.overall).toBe("green");
  });

  it("makes a high bounce rate amber", () => {
    const status = classifyStatusNow({
      ...healthy,
      bounces: 6,
      sentMails: 100,
    });
    expect(status.signals.mail).toBe("amber");
    expect(status.overall).toBe("amber");
  });

  it("shows stale desktop devices as information only", () => {
    const status = classifyStatusNow({
      ...healthy,
      staleDesktop: 40,
      recentDesktop: 50,
    });
    expect(status.signals.desktop).toBe("info");
    expect(status.overall).toBe("green");
  });

  it("makes an Electric outage red despite several amber signals", () => {
    expect(
      classifyStatusNow({
        ...healthy,
        electric: "unhealthy",
        bounces: 50,
        findings: 3,
      }).overall,
    ).toBe("red");
  });
});

describe("bouncesNeedAttention", () => {
  it.each([
    [2, 2, false], // under the minimum count, even at 100 %
    [3, 100, false], // 3 %: normal noise on a busy instance
    [5, 100, false], // exactly 5 % is not over the limit
    [6, 100, true],
    [3, 10, true],
    [3, 0, true], // bounces for mail sent before the window
  ])("%i bounces of %i sent → %s", (bounces, sentMails, expected) =>
    expect(bouncesNeedAttention({ bounces, sentMails })).toBe(expected),
  );
});
