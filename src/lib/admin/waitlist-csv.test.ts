import { describe, expect, it } from "vitest";
import { buildWaitlistCsv } from "./waitlist-csv";

const at = new Date("2026-11-20T10:00:00Z");

describe("buildWaitlistCsv", () => {
  it("keeps ordinary rows unchanged", () => {
    expect(buildWaitlistCsv([{ email: "a@example.com", createdAt: at }])).toBe(
      "email,tilmeldt\na@example.com,2026-11-20",
    );
  });

  it("quotes a value with a comma so the row keeps two columns", () => {
    const csv = buildWaitlistCsv([{ email: "a,b@example.com", createdAt: at }]);
    expect(csv.split("\n")[1]).toBe('"a,b@example.com",2026-11-20');
  });

  it("doubles quotes inside a quoted cell", () => {
    const csv = buildWaitlistCsv([{ email: 'a"b@example.com', createdAt: at }]);
    expect(csv.split("\n")[1]).toBe('"a""b@example.com",2026-11-20');
  });

  it("neutralizes a formula prefix", () => {
    const csv = buildWaitlistCsv([
      { email: "=HYPERLINK(1)@example.com", createdAt: at },
      { email: "@SUM(A1)", createdAt: at },
    ]);
    const [, first, second] = csv.split("\n");
    expect(first).toBe("'=HYPERLINK(1)@example.com,2026-11-20");
    expect(second).toBe("'@SUM(A1),2026-11-20");
  });

  it("quotes a newline so it cannot start a new row", () => {
    const csv = buildWaitlistCsv([
      { email: "a@example.com\n=1+1", createdAt: at },
    ]);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain('"a@example.com\n=1+1"');
  });
});
