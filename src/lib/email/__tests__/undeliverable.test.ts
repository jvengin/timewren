import { afterEach, describe, expect, it, vi } from "vitest";
import { isUndeliverableAddress } from "../undeliverable";

describe("isUndeliverableAddress", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    "probe+ck2e4037@example.com",
    "a@example.net",
    "IDOR Test <idor@mail-test.example>",
    "token@test.example",
    "owner@seeded-org.demo",
    "x@foo.invalid",
    "x@localhost",
    "demo@timetrack.dk",
  ])("stops %s", (address) => {
    expect(isUndeliverableAddress(address)).toBe(true);
  });

  it.each([
    "test@firma.dk",
    "kunde+e2e@firma.dk",
    "mads@timetrack.dk",
    "Mads <mads@mahoje.dk>",
    "a@example.com.dk",
    "a@demo.dk",
  ])("delivers %s", (address) => {
    expect(isUndeliverableAddress(address)).toBe(false);
  });

  it("stops the synthetic monitoring account", () => {
    vi.stubEnv("SYNTHETIC_USER_EMAILS", "syntetisk@firma.dk");
    expect(isUndeliverableAddress("syntetisk@firma.dk")).toBe(true);
  });
});
