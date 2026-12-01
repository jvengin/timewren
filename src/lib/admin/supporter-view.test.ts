import { describe, expect, it } from "vitest";
import {
  auditDetailsForRole,
  ipForRole,
  maskEmail,
  redactAuditDetails,
  searchUserTitles,
  seesAdminOnlyData,
  textForRole,
} from "./supporter-view";

describe("seesAdminOnlyData", () => {
  it("is true for admins only", () => {
    expect(seesAdminOnlyData("admin")).toBe(true);
    expect(seesAdminOnlyData("supporter")).toBe(false);
    expect(seesAdminOnlyData("user")).toBe(false);
    expect(seesAdminOnlyData(null)).toBe(false);
    expect(seesAdminOnlyData(undefined)).toBe(false);
  });
});

describe("maskEmail", () => {
  it("keeps the domain only", () => {
    expect(maskEmail("kunde@firma.dk")).toBe("…@firma.dk");
    expect(maskEmail("no-at-sign")).toBe("…");
    expect(maskEmail(null)).toBeNull();
  });
});

describe("admin.search.global user results", () => {
  const user = { name: "Jens Hansen", email: "jens@firma.dk", role: "user" };

  it("admin sees the email", () => {
    expect(searchUserTitles(user, "admin")).toEqual({
      title: "Jens Hansen",
      subtitle: "jens@firma.dk",
    });
  });

  it("supporter sees the domain only", () => {
    const out = searchUserTitles(user, "supporter");
    expect(out).toEqual({ title: "Jens Hansen", subtitle: "…@firma.dk" });
    expect(JSON.stringify(out)).not.toContain("jens@");
  });

  it("supporter gets no email as title for a user without a name", () => {
    const out = searchUserTitles(
      { name: "", email: "jens@firma.dk", role: "supporter" },
      "supporter",
    );
    expect(out).toEqual({
      title: "…@firma.dk",
      subtitle: "…@firma.dk · supporter",
    });
  });
});

describe("admin.getUserTimeline and admin.getActivityLog details", () => {
  const details = {
    reason: "Ticket #42 fra jens@firma.dk",
    targetEmail: "jens@firma.dk",
    targetName: "Jens Hansen",
    ipAddress: "192.0.2.10",
    nested: { recipient: "kunde@firma.dk", list: ["a@b.dk", 3] },
    count: 2,
  };

  it("admin sees the full details", () => {
    expect(auditDetailsForRole(details, "admin")).toBe(details);
  });

  it("supporter sees masked emails and no IP", () => {
    const out = auditDetailsForRole(details, "supporter");
    expect(out).toEqual({
      reason: "Ticket #42 fra …@firma.dk",
      targetEmail: "…@firma.dk",
      targetName: "Jens Hansen",
      nested: { recipient: "…@firma.dk", list: ["…@b.dk", 3] },
      count: 2,
    });
    expect(JSON.stringify(out)).not.toMatch(/jens@|kunde@|192\.0\.2/);
  });

  it("keeps null and primitive details", () => {
    expect(redactAuditDetails(null)).toBeNull();
    expect(redactAuditDetails(5)).toBe(5);
    expect(redactAuditDetails({ email: 12 })).toEqual({ email: 12 });
  });

  it("masks an email key without an @ completely", () => {
    expect(redactAuditDetails({ email: "jens" })).toEqual({ email: "…" });
  });

  it("stops at deep nesting instead of passing it through", () => {
    let deep: Record<string, unknown> = { email: "x@y.dk" };
    for (let i = 0; i < 10; i++) deep = { inner: deep };
    expect(JSON.stringify(redactAuditDetails(deep))).not.toContain("x@");
  });
});

describe("login and audit IP addresses", () => {
  it("admin sees the IP, supporter does not", () => {
    expect(ipForRole("192.0.2.10", "admin")).toBe("192.0.2.10");
    expect(ipForRole("192.0.2.10", "supporter")).toBeNull();
  });
});

describe("free text a user typed", () => {
  it("masks addresses for a supporter and keeps the rest", () => {
    expect(textForRole("Faktura til bo@kunde.dk", "supporter")).toBe(
      "Faktura til …@kunde.dk",
    );
    expect(textForRole("Faktura til bo@kunde.dk", "admin")).toBe(
      "Faktura til bo@kunde.dk",
    );
    expect(textForRole(null, "supporter")).toBeNull();
  });
});
