import dns from "node:dns/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isBlockedAddress, validateUrlForSSRF } from "./ssrf-protection";

// IP-literaler DNS-resolver til sig selv, så disse tests rammer
// hostname-checkene deterministisk uden netværksafhængighed.
describe("validateUrlForSSRF (#203)", () => {
  it("afviser http (kræver https)", async () => {
    expect(await validateUrlForSSRF("http://example.com/hook")).toBeTruthy();
  });

  it("afviser loopback og private IPv4-ranges", async () => {
    expect(await validateUrlForSSRF("https://127.0.0.1/hook")).toBeTruthy();
    expect(await validateUrlForSSRF("https://10.0.0.5/hook")).toBeTruthy();
    expect(await validateUrlForSSRF("https://192.168.1.1/hook")).toBeTruthy();
    expect(await validateUrlForSSRF("https://169.254.169.254/")).toBeTruthy();
  });

  it("afviser CGNAT-rangen 100.64.0.0/10", async () => {
    expect(await validateUrlForSSRF("https://100.64.0.1/hook")).toBeTruthy();
    expect(await validateUrlForSSRF("https://100.127.255.254/")).toBeTruthy();
  });

  it("tillader offentlige IP'er lige uden for CGNAT-rangen", async () => {
    expect(await validateUrlForSSRF("https://100.63.255.255/")).toBeNull();
    expect(await validateUrlForSSRF("https://100.128.0.1/")).toBeNull();
  });

  it("afviser IPv4-mapped IPv6 mod loopback/private (rebinding-smuthul)", async () => {
    expect(
      await validateUrlForSSRF("https://[::ffff:127.0.0.1]/hook"),
    ).toBeTruthy();
    expect(
      await validateUrlForSSRF("https://[::ffff:10.0.0.1]/hook"),
    ).toBeTruthy();
    // Hex-form af de samme adresser — nogle Node-versioners URL-parser
    // normaliserer dotted-form hertil, så begge SKAL fanges.
    expect(
      await validateUrlForSSRF("https://[::ffff:7f00:1]/hook"),
    ).toBeTruthy();
    expect(
      await validateUrlForSSRF("https://[::ffff:a00:1]/hook"),
    ).toBeTruthy();
    // Offentlig IPv4-mapped (8.8.8.8) skal stadig tillades i begge former.
    expect(await validateUrlForSSRF("https://[::ffff:8.8.8.8]/")).toBeNull();
    expect(await validateUrlForSSRF("https://[::ffff:808:808]/")).toBeNull();
  });

  it("afviser NAT64, 6to4 og IPv4-kompatible adresser mod interne IPv4", async () => {
    // 64:ff9b::/96 (NAT64) med 127.0.0.1 og 10.0.0.1
    expect(await validateUrlForSSRF("https://[64:ff9b::7f00:1]/")).toBeTruthy();
    expect(
      await validateUrlForSSRF("https://[64:ff9b::10.0.0.1]/"),
    ).toBeTruthy();
    // 2002::/16 (6to4) med 169.254.169.254 og 192.168.1.1
    expect(
      await validateUrlForSSRF("https://[2002:a9fe:a9fe::1]/"),
    ).toBeTruthy();
    expect(await validateUrlForSSRF("https://[2002:c0a8:101::]/")).toBeTruthy();
    // IPv4-kompatibel ::a.b.c.d
    expect(await validateUrlForSSRF("https://[::127.0.0.1]/")).toBeTruthy();
    // Lokal NAT64 og multicast
    expect(await validateUrlForSSRF("https://[64:ff9b:1::1]/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://[ff02::1]/")).toBeTruthy();
    // Offentlige mål gennem NAT64/6to4 er stadig tilladt
    expect(await validateUrlForSSRF("https://[64:ff9b::808:808]/")).toBeNull();
    expect(await validateUrlForSSRF("https://[2002:808:808::1]/")).toBeNull();
  });

  it("afviser 198.18.0.0/15 og 224.0.0.0/4 og nyere", async () => {
    expect(await validateUrlForSSRF("https://198.18.0.1/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://198.19.255.254/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://224.0.0.1/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://239.255.255.250/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://240.0.0.1/")).toBeTruthy();
    expect(await validateUrlForSSRF("https://198.20.0.1/")).toBeNull();
    expect(await validateUrlForSSRF("https://223.255.255.254/")).toBeNull();
  });

  it("ved forbindelsen: isBlockedAddress dækker de samme intervaller", () => {
    expect(isBlockedAddress("64:ff9b::a00:1", 6)).toBe(true);
    expect(isBlockedAddress("2002:7f00:1::", 6)).toBe(true);
    expect(isBlockedAddress("::a00:1", 6)).toBe(true);
    expect(isBlockedAddress("fe80::1", 6)).toBe(true);
    expect(isBlockedAddress("fd12:3456::1", 6)).toBe(true);
    expect(isBlockedAddress("198.18.5.5", 4)).toBe(true);
    expect(isBlockedAddress("2606:4700::1111", 6)).toBe(false);
    expect(isBlockedAddress("8.8.8.8", 4)).toBe(false);
  });

  it("et værtsnavn, der begynder med fc/fd, er ikke en ULA-adresse", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
    ] as never);
    expect(await validateUrlForSSRF("https://fdm.dk/")).toBeNull();
  });

  it("afviser IPv6-loopback og blocked hostnames", async () => {
    expect(await validateUrlForSSRF("https://[::1]/hook")).toBeTruthy();
    expect(await validateUrlForSSRF("https://localhost/hook")).toBeTruthy();
    expect(
      await validateUrlForSSRF("https://metadata.google.internal/"),
    ).toBeTruthy();
  });
});

describe("validateUrlForSSRF: DNS-fejl (#1111)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const dnsFails = () =>
    vi.spyOn(dns, "lookup").mockRejectedValue(
      Object.assign(new Error("getaddrinfo ENOTFOUND"), {
        code: "ENOTFOUND",
      }),
    );

  it("afviser en URL hvis DNS-opslaget fejler (fail closed)", async () => {
    dnsFails();
    expect(
      await validateUrlForSSRF("https://findes-ikke.example/hook", {
        rejectOnDnsFailure: true,
      }),
    ).toBeTruthy();
  });

  it("lader standardkaldet (gem-validering) være uændret ved DNS-fejl", async () => {
    dnsFails();
    expect(
      await validateUrlForSSRF("https://findes-ikke.example/hook"),
    ).toBeNull();
  });
});
