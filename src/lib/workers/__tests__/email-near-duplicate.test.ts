import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  findNearDuplicateTaskId,
  nearDuplicateWhere,
} from "../email-near-duplicate";

const dialect = new PgDialect();
const render = (where: ReturnType<typeof nearDuplicateWhere>) => {
  if (!where) throw new Error("no where");
  return dialect.sqlToQuery(where);
};
const base = {
  userId: "u-1",
  subjectDomainHash: "h",
  since: new Date("2026-11-28T10:00:00Z"),
};

describe("nær-dublet ved mailsynk (#1355)", () => {
  it("fletter kun ind i en opgave i samme organisation som AI-samtykket", () => {
    const q = render(nearDuplicateWhere({ ...base, orgId: "org-a" }));
    expect(q.sql).toContain('"tasks"."organization_id" = $');
    expect(q.params).toContain("org-a");
    expect(q.params).toContain("u-1");
  });

  it("uden organisation: kun opgaver uden organisation", () => {
    const q = render(nearDuplicateWhere({ ...base, orgId: null }));
    expect(q.sql).toContain('"tasks"."organization_id" is null');
  });

  it("slår op via opgaven og returnerer dens id", async () => {
    const calls: Record<string, unknown[]> = {};
    const chain = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === "then") {
            return (resolve: (v: unknown) => void) =>
              resolve([{ taskId: "task-a" }]);
          }
          return (...args: unknown[]) => {
            calls[prop] = args;
            return chain;
          };
        },
      },
    );
    const id = await findNearDuplicateTaskId(chain as never, {
      ...base,
      orgId: "org-a",
    });
    expect(id).toBe("task-a");
    expect(calls.innerJoin).toBeDefined();
    expect(calls.limit).toEqual([1]);
  });
});
