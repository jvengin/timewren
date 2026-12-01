import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { aiSuggestionTaskScope } from "../ai-suggestions-scope";

const dialect = new PgDialect();

describe("aiSuggestionTaskScope (cron ai-suggestions)", () => {
  it("uden organisation: kun brugerens egne opgaver uden organisation", () => {
    const q = dialect.sqlToQuery(aiSuggestionTaskScope("u-1", null));
    expect(q.sql).toContain('"tasks"."user_id" = $1');
    expect(q.sql).toContain('"tasks"."organization_id" is null');
    expect(q.params).toEqual(["u-1"]);
  });

  it("med organisation: kun den organisations opgaver", () => {
    const q = dialect.sqlToQuery(aiSuggestionTaskScope("u-1", "org-1"));
    expect(q.sql).toContain('"tasks"."organization_id" = $2');
    expect(q.sql).not.toContain("is null");
    expect(q.params).toEqual(["u-1", "org-1"]);
  });
});
