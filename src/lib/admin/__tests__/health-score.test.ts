import { describe, expect, it } from "vitest";
import {
  computeHealthScore,
  type HealthScoreInputs,
  healthLabel,
} from "../health-score";

const NOW = new Date("2026-11-29T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const empty: HealthScoreInputs = {
  emailVerified: false,
  onboardingCompleted: false,
  isFlagged: false,
  banned: false,
  hasAccountingIntegration: false,
  lastLoginAt: null,
  loginsLast30Days: 0,
  subscription: null,
  clients: 0,
  projects: 0,
  timeEntries: 0,
  invoices: 0,
  calendarConnections: 0,
};

describe("computeHealthScore", () => {
  it("scores a user with nothing as 0, never logged in", () => {
    const r = computeHealthScore(empty, NOW);
    expect(r.score).toBe(0);
    expect(r.label).toBe("Kritisk");
    expect(r.breakdown.recency.daysSinceLogin).toBe(Number.POSITIVE_INFINITY);
  });

  it("caps a fully engaged paying user at 100", () => {
    const r = computeHealthScore(
      {
        ...empty,
        emailVerified: true,
        onboardingCompleted: true,
        hasAccountingIntegration: true,
        lastLoginAt: daysAgo(1),
        loginsLast30Days: 20,
        subscription: {
          status: "active",
          trialEndsAt: null,
          pastDueSince: null,
        },
        clients: 2,
        projects: 3,
        timeEntries: 21,
        invoices: 1,
        calendarConnections: 1,
      },
      NOW,
    );
    // 25 + 25 + 25 + min(8+4+3, 15) + 10
    expect(r.score).toBe(100);
    expect(r.breakdown.engagement.score).toBe(15);
    expect(r.breakdown.value.score).toBe(10);
  });

  it("adds each category on its thresholds", () => {
    const r = computeHealthScore(
      {
        ...empty,
        emailVerified: true, // +5
        lastLoginAt: daysAgo(14), // 20
        loginsLast30Days: 5, // +5
        subscription: {
          status: "trialing", // 15
          trialEndsAt: daysAgo(-3),
          pastDueSince: null,
        },
        timeEntries: 20, // +4 activation, not > 20 for value
      },
      NOW,
    );
    expect(r.breakdown).toMatchObject({
      recency: { score: 20, daysSinceLogin: 14 },
      activation: { score: 9 },
      monetization: { score: 15, subscriptionStatus: "trialing" },
      engagement: { score: 5 },
      value: { score: 0 },
    });
    expect(r.score).toBe(49);
    expect(r.label).toBe("I risiko");
  });

  it("applies penalties and never goes below 0", () => {
    const r = computeHealthScore(
      {
        ...empty,
        isFlagged: true,
        banned: true,
        lastLoginAt: daysAgo(31), // 5
        subscription: {
          status: "past_due", // 5
          trialEndsAt: null,
          pastDueSince: daysAgo(2),
        },
      },
      NOW,
    );
    expect(r.penalties).toEqual({ flagged: 20, banned: 40, pastDue: 10 });
    expect(r.score).toBe(0);
  });

  it("recency steps at 7, 14, 30 and 60 days", () => {
    const at = (d: number) =>
      computeHealthScore({ ...empty, lastLoginAt: daysAgo(d) }, NOW).breakdown
        .recency.score;
    expect([
      at(7),
      at(8),
      at(14),
      at(15),
      at(30),
      at(31),
      at(60),
      at(61),
    ]).toEqual([25, 20, 20, 12, 12, 5, 5, 0]);
  });
});

describe("healthLabel", () => {
  it("maps score bands", () => {
    expect([80, 79, 60, 59, 40, 39, 20, 19].map(healthLabel)).toEqual([
      "Fantastisk",
      "Sund",
      "Sund",
      "I risiko",
      "I risiko",
      "Svag",
      "Svag",
      "Kritisk",
    ]);
  });
});
