import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { adminUserSearchCondition } from "../user-search";

it("matches name fragments and exact case-insensitive IDs and emails", () => {
  const condition = adminUserSearchCondition("Ab_C%@example.test");
  expect(condition).toBeDefined();
  const query = new PgDialect().sqlToQuery(condition!);
  expect(query.sql).toContain('"user"."name" ilike');
  expect(query.sql).toContain('lower("user"."id") = lower(');
  expect(query.sql).toContain('lower("user"."email") = lower(');
  expect(query.params).toEqual([
    "%Ab\\_C\\%@example.test%",
    "Ab_C%@example.test",
    "Ab_C%@example.test",
  ]);
});
