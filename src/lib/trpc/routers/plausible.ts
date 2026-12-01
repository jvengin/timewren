import { z } from "zod";
import { brandFilterSchema, selectedBrand } from "@/lib/admin/brand-filter";
import { cached } from "@/lib/cache";
import {
  getAggregateStats,
  getCountryBreakdown,
  getDeviceBreakdown,
  getGoalConversions,
  getRealtimeVisitors,
  getTopPages,
  getTrafficSources,
  getVisitorTimeseries,
  plausibleSiteFor,
} from "@/lib/plausible";
import { router, supporterProcedure } from "../trpc";

// Plausible analytics don't need to be real-time; cache the API responses
// briefly to avoid hammering the external API on dashboard re-renders.
const PLAUSIBLE_TTL = 300; // 5 minutes

const dateRangeSchema = z.enum(["day", "7d", "30d", "6mo", "12mo", "all"]);

/** Every traffic procedure takes the admin brand filter (#1380). */
const brandInput = z.object({ brand: brandFilterSchema });

/**
 * The Plausible site for the chosen brand, or null without an API key or
 * when the brand has no site of its own (plausibleSiteFor). Null means "not
 * configured", so a TimeWren choice never shows the TimeTrack site's numbers.
 */
function siteFor(brand: z.infer<typeof brandFilterSchema>): string | null {
  return plausibleSiteFor(selectedBrand(brand));
}

export const plausibleRouter = router({
  isConfigured: supporterProcedure
    .input(brandInput.optional())
    .query(({ input }) => {
      return siteFor(input?.brand) !== null;
    }),

  realtimeVisitors: supporterProcedure
    .input(brandInput.optional())
    .query(async ({ input }) => {
      const siteId = siteFor(input?.brand);
      if (!siteId) return null;
      return getRealtimeVisitors(siteId);
    }),

  getAggregateStats: supporterProcedure
    .input(brandInput.extend({ dateRange: dateRangeSchema }))
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:aggregate:${siteId}:${input.dateRange}`,
        PLAUSIBLE_TTL,
        () => getAggregateStats(siteId, input.dateRange),
      );
    }),

  getVisitorTimeseries: supporterProcedure
    .input(brandInput.extend({ dateRange: dateRangeSchema }))
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:timeseries:${siteId}:${input.dateRange}`,
        PLAUSIBLE_TTL,
        () => getVisitorTimeseries(siteId, input.dateRange),
      );
    }),

  getTopPages: supporterProcedure
    .input(
      brandInput.extend({
        dateRange: dateRangeSchema,
        limit: z.number().min(1).max(50).default(10),
      }),
    )
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:toppages:${siteId}:${input.dateRange}:${input.limit}`,
        PLAUSIBLE_TTL,
        () => getTopPages(siteId, input.dateRange, input.limit),
      );
    }),

  getTrafficSources: supporterProcedure
    .input(
      brandInput.extend({
        dateRange: dateRangeSchema,
        limit: z.number().min(1).max(50).default(10),
      }),
    )
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:sources:${siteId}:${input.dateRange}:${input.limit}`,
        PLAUSIBLE_TTL,
        () => getTrafficSources(siteId, input.dateRange, input.limit),
      );
    }),

  getDeviceBreakdown: supporterProcedure
    .input(
      brandInput.extend({
        dateRange: dateRangeSchema,
        dimension: z.enum(["device", "browser", "os"]).default("device"),
      }),
    )
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:device:${siteId}:${input.dateRange}:${input.dimension}`,
        PLAUSIBLE_TTL,
        () => getDeviceBreakdown(siteId, input.dateRange, input.dimension),
      );
    }),

  getCountryBreakdown: supporterProcedure
    .input(
      brandInput.extend({
        dateRange: dateRangeSchema,
        limit: z.number().min(1).max(50).default(10),
      }),
    )
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:country:${siteId}:${input.dateRange}:${input.limit}`,
        PLAUSIBLE_TTL,
        () => getCountryBreakdown(siteId, input.dateRange, input.limit),
      );
    }),

  getGoalConversions: supporterProcedure
    .input(brandInput.extend({ dateRange: dateRangeSchema }))
    .query(async ({ input }) => {
      const siteId = siteFor(input.brand);
      if (!siteId) return null;
      return cached(
        `plausible:goals:${siteId}:${input.dateRange}`,
        PLAUSIBLE_TTL,
        () => getGoalConversions(siteId, input.dateRange),
      );
    }),
});
