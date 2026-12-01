import { describe, expect, it } from "vitest";
import { unbannableDomainReason } from "../bannable-domain";

describe("unbannableDomainReason", () => {
  it.each(["gmail.com", " Gmail.com ", "hotmail.com"])(
    "refuses the free mail provider %s",
    (domain) => {
      expect(unbannableDomainReason(domain)).toBe("free_email");
    },
  );

  it.each(["timetrack.dk", "timewren.com", "mahoje.dk"])(
    "refuses our own domain %s",
    (domain) => {
      expect(unbannableDomainReason(domain)).toBe("own_domain");
    },
  );

  it("allows a spam domain", () => {
    expect(unbannableDomainReason("spam-farm.xyz")).toBeNull();
  });
});
