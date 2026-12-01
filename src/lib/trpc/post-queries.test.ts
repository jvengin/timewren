import { createTRPCClient, httpLink } from "@trpc/client";
import { initTRPC } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import superjson from "superjson";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { sendsQueryAsPost } from "./post-queries";

describe("queries med stort input som POST (#1355)", () => {
  it("vælger kun de navngivne queries", () => {
    expect(
      sendsQueryAsPost({ type: "query", path: "autopilot.suggestDay" }),
    ).toBe(true);
    expect(sendsQueryAsPost({ type: "query", path: "time.list" })).toBe(false);
    expect(
      sendsQueryAsPost({ type: "mutation", path: "autopilot.suggestDay" }),
    ).toBe(false);
  });

  it("500 aktivitetsblokke kommer igennem uden en lang URL", async () => {
    const t = initTRPC.create({ transformer: superjson });
    const router = t.router({
      autopilot: t.router({
        suggestDay: t.procedure
          .input(
            z.object({
              activity: z.array(
                z.object({ start: z.date(), end: z.date(), label: z.string() }),
              ),
            }),
          )
          .query(({ input }) => input.activity.length),
      }),
    });
    const seen: { method: string; urlLength: number }[] = [];
    const client = createTRPCClient<typeof router>({
      links: [
        httpLink({
          url: "http://localhost/api/trpc",
          transformer: superjson,
          methodOverride: "POST",
          fetch: async (url, init) => {
            const req = new Request(url, init);
            seen.push({ method: req.method, urlLength: req.url.length });
            return fetchRequestHandler({
              endpoint: "/api/trpc",
              req,
              router,
              allowMethodOverride: true,
              createContext: () => ({}),
            });
          },
        }),
      ],
    });
    const activity = Array.from({ length: 500 }, (_, i) => ({
      start: new Date(Date.UTC(2026, 10, 28, 8, i % 60)),
      end: new Date(Date.UTC(2026, 10, 28, 9, i % 60)),
      label: `github.com/mahope/timetrack/pull/${i} – review af ændringer`,
    }));
    expect(await client.autopilot.suggestDay.query({ activity })).toBe(500);
    expect(seen[0].method).toBe("POST");
    // Node afviser request-linjer over 16 kB (431)
    expect(seen[0].urlLength).toBeLessThan(200);
  });
});
