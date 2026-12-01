import { TIMEWREN_STRIPE_BRAND } from "@/lib/billing/timewren-stripe";
import { timewrenPlans } from "@/lib/brands/timewren-pricing";
import {
  cycleListPriceForSubscription,
  monthlyListPriceForSubscription,
} from "@/lib/config";
import { STORE_PRICE_CURRENCY } from "@/lib/store-billing/products";

/**
 * Admin MRR per currency (#1381, decided 28/11-2026).
 *
 * TimeTrack bills in DKK (Alunta, and the App Store / Google Play products,
 * whose prices are set in DKK). TimeWren Cloud bills in EUR with Stripe. Each
 * subscription is valued in its own currency, and totals are shown in DKK by
 * converting EUR at DKK_PER_EUR.
 */

/**
 * DKK per EUR for admin totals: the ERM II central rate. The krone is pegged
 * to the euro in ERM II at 7.46038 (Danmarks Nationalbank keeps it within a
 * narrow band), so a fixed rate keeps month-over-month MRR free of exchange
 * noise. The bookkeeping guide's DKK figures are estimates on the same rate;
 * the books use the rate of the actual payout.
 */
export const DKK_PER_EUR = 7.46038;

export type MrrCurrency = "DKK" | "EUR";
export const MRR_CURRENCIES: readonly MrrCurrency[] = ["DKK", "EUR"];

export type CurrencyAmounts = Record<MrrCurrency, number>;

export interface PricedSubscription {
  planTier?: string | null;
  billingCycle?: string | null;
  seatCount?: number | null;
  aluntaPlanId?: string | null;
  /** Whether a Stripe subscription exists (the id itself is not needed). */
  hasStripeSubscription?: boolean | null;
  storeProvider?: string | null;
  /** Brand the subscription bills under (workspace brand, else the owner's). */
  billingBrand?: string | null;
}

/**
 * The currency a subscription is billed in. Store purchases use the store
 * product's currency. A Stripe id counts as EUR only on a TimeWren workspace:
 * TimeTrack rows can carry a historical Stripe id from before Alunta (same
 * rule as `timewrenStripeRow`).
 */
export function subscriptionCurrency(sub: PricedSubscription): MrrCurrency {
  if (sub.storeProvider) return STORE_PRICE_CURRENCY;
  if (sub.hasStripeSubscription && sub.billingBrand === TIMEWREN_STRIPE_BRAND) {
    return "EUR";
  }
  return "DKK";
}

/**
 * Monthly EUR list price of a TimeWren Stripe subscription: the plan's
 * monthly price, times the paid seats for per-user plans (Stripe bills
 * quantity × unit price; TimeWren is monthly only).
 */
function timewrenMonthlyEur(sub: PricedSubscription): number {
  const plan = timewrenPlans().find((p) => p.tier === (sub.planTier ?? "solo"));
  if (!plan) return 0;
  const seats = sub.seatCount ?? plan.minUsers;
  return plan.monthly.EUR * (plan.perUser ? seats : 1);
}

/** Monthly-normalised list price (before discount) in the billing currency. */
export function monthlyListPrice(sub: PricedSubscription): {
  currency: MrrCurrency;
  amount: number;
} {
  const currency = subscriptionCurrency(sub);
  return {
    currency,
    amount:
      currency === "EUR"
        ? timewrenMonthlyEur(sub)
        : monthlyListPriceForSubscription(sub),
  };
}

/** Per-cycle list price (before discount) in the billing currency. */
export function cycleListPrice(sub: PricedSubscription): {
  currency: MrrCurrency;
  amount: number;
} {
  const currency = subscriptionCurrency(sub);
  return {
    currency,
    amount:
      currency === "EUR"
        ? timewrenMonthlyEur(sub)
        : cycleListPriceForSubscription(sub),
  };
}

/** An amount in DKK, converting EUR at DKK_PER_EUR. */
export function toDkk(amount: number, currency: MrrCurrency): number {
  return currency === "EUR" ? amount * DKK_PER_EUR : amount;
}

/** Monthly list price converted to DKK, for totals across currencies. */
export function monthlyListPriceDkk(sub: PricedSubscription): number {
  const { currency, amount } = monthlyListPrice(sub);
  return toDkk(amount, currency);
}

/** Per-cycle list price converted to DKK, for totals across currencies. */
export function cycleListPriceDkk(sub: PricedSubscription): number {
  const { currency, amount } = cycleListPrice(sub);
  return toDkk(amount, currency);
}

export function emptyCurrencyAmounts(): CurrencyAmounts {
  return { DKK: 0, EUR: 0 };
}

/**
 * MRR (after discount) per currency, and the total in DKK. Amounts are
 * rounded to two decimals.
 */
export function mrrByCurrency(
  subs: (PricedSubscription & { discountPercent?: number | null })[],
): { byCurrency: CurrencyAmounts; totalDkk: number } {
  const byCurrency = emptyCurrencyAmounts();
  for (const sub of subs) {
    const { currency, amount } = monthlyListPrice(sub);
    byCurrency[currency] += amount * (1 - (sub.discountPercent || 0) / 100);
  }
  const totalDkk = byCurrency.DKK + toDkk(byCurrency.EUR, "EUR");
  return {
    byCurrency: {
      DKK: round2(byCurrency.DKK),
      EUR: round2(byCurrency.EUR),
    },
    totalDkk: round2(totalDkk),
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
