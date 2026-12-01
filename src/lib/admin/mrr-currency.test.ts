import { describe, expect, it } from "vitest";
import { SUBSCRIPTION_PRICE_MONTHLY } from "@/lib/config";
import {
  DKK_PER_EUR,
  monthlyListPrice,
  mrrByCurrency,
  subscriptionCurrency,
} from "./mrr-currency";

const aluntaSolo = { planTier: "solo", billingCycle: "monthly" };
const timewrenSolo = {
  planTier: "solo",
  billingCycle: "monthly",
  hasStripeSubscription: true,
  billingBrand: "timewren",
};

describe("subscriptionCurrency", () => {
  it("bills TimeWren Stripe subscriptions in EUR", () => {
    expect(subscriptionCurrency(timewrenSolo)).toBe("EUR");
  });

  it("keeps a historical Stripe id on a TimeTrack workspace in DKK", () => {
    expect(
      subscriptionCurrency({
        ...aluntaSolo,
        hasStripeSubscription: true,
        billingBrand: "timetrack",
      }),
    ).toBe("DKK");
  });

  it("uses the store product currency for store purchases", () => {
    expect(
      subscriptionCurrency({
        ...aluntaSolo,
        storeProvider: "apple",
        billingBrand: "timetrack",
      }),
    ).toBe("DKK");
  });

  it("bills Alunta subscriptions in DKK", () => {
    expect(subscriptionCurrency(aluntaSolo)).toBe("DKK");
  });
});

describe("monthlyListPrice", () => {
  it("values TimeWren with the EUR price list, per paid seat on team", () => {
    expect(monthlyListPrice(timewrenSolo)).toEqual({
      currency: "EUR",
      amount: 11,
    });
    expect(
      monthlyListPrice({ ...timewrenSolo, planTier: "team", seatCount: 4 }),
    ).toEqual({ currency: "EUR", amount: 28 });
  });

  it("values TimeTrack with the DKK price book", () => {
    expect(monthlyListPrice(aluntaSolo)).toEqual({
      currency: "DKK",
      amount: SUBSCRIPTION_PRICE_MONTHLY,
    });
  });
});

describe("mrrByCurrency", () => {
  it("sums per currency and converts EUR to DKK at the ERM II central rate", () => {
    const result = mrrByCurrency([
      aluntaSolo,
      { ...aluntaSolo, discountPercent: 50 },
      timewrenSolo,
      { ...timewrenSolo, planTier: "team", seatCount: 4, discountPercent: 25 },
    ]);
    const dkk = SUBSCRIPTION_PRICE_MONTHLY * 1.5;
    const eur = 11 + 28 * 0.75;
    expect(result.byCurrency).toEqual({
      DKK: Math.round(dkk * 100) / 100,
      EUR: eur,
    });
    expect(result.totalDkk).toBe(
      Math.round((dkk + eur * DKK_PER_EUR) * 100) / 100,
    );
  });

  it("uses the fixed rate 7.46038", () => {
    expect(mrrByCurrency([timewrenSolo]).totalDkk).toBe(82.06);
  });
});
