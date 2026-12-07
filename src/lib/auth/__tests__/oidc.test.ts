import { describe, expect, it } from "vitest";
import {
  OIDC_DEFAULT_NAME,
  OIDC_PROVIDER_ID,
  oidcEnvName,
  oidcGenericOAuthConfig,
  oidcSettings,
  parseOidcScopes,
  readOidcSettings,
} from "../oidc";

const DISCOVERY = "https://auth.example.com/.well-known/openid-configuration";

const FULL = {
  OIDC_DISCOVERY_URL: DISCOVERY,
  OIDC_CLIENT_ID: "timewren",
  OIDC_CLIENT_SECRET: "s3cret",
};

describe("oidcEnvName", () => {
  it("følger brandets præfiks som de andre udbydere", () => {
    expect(oidcEnvName("timetrack", "CLIENT_ID")).toBe("OIDC_CLIENT_ID");
    expect(oidcEnvName("timewren", "DISCOVERY_URL")).toBe(
      "TIMEWREN_OIDC_DISCOVERY_URL",
    );
  });
});

describe("readOidcSettings", () => {
  it("er slået fra uden variabler", () => {
    expect(readOidcSettings("timetrack", {})).toEqual({ status: "off" });
    expect(oidcSettings("timetrack", {})).toBeNull();
  });

  it("læser en fuld opsætning med standardnavn og -scopes", () => {
    expect(readOidcSettings("timetrack", FULL)).toEqual({
      status: "ok",
      settings: {
        discoveryUrl: DISCOVERY,
        clientId: "timewren",
        clientSecret: "s3cret",
        name: OIDC_DEFAULT_NAME,
        scopes: ["openid", "profile", "email"],
      },
    });
  });

  it("bruger OIDC_PROVIDER_NAME og OIDC_SCOPES", () => {
    const settings = oidcSettings("timetrack", {
      ...FULL,
      OIDC_PROVIDER_NAME: " Authelia ",
      OIDC_SCOPES: "openid profile email groups",
    });
    expect(settings?.name).toBe("Authelia");
    expect(settings?.scopes).toEqual(["openid", "profile", "email", "groups"]);
  });

  it("melder hvilke variabler der mangler", () => {
    expect(
      readOidcSettings("timetrack", { OIDC_CLIENT_ID: "timewren" }),
    ).toEqual({
      status: "invalid",
      reason: "OIDC_DISCOVERY_URL, OIDC_CLIENT_SECRET not set",
    });
  });

  it("kræver https, undtagen mod localhost", () => {
    const withUrl = (url: string) =>
      readOidcSettings("timetrack", { ...FULL, OIDC_DISCOVERY_URL: url });
    expect(withUrl("http://auth.example.com/.well-known/x")).toEqual({
      status: "invalid",
      reason:
        "OIDC_DISCOVERY_URL must use https (http is only allowed for localhost)",
    });
    expect(withUrl("not a url")).toEqual({
      status: "invalid",
      reason: "OIDC_DISCOVERY_URL is not a valid URL",
    });
    expect(withUrl("http://localhost:9091/.well-known/x").status).toBe("ok");
    expect(withUrl("http://127.0.0.1:9091/.well-known/x").status).toBe("ok");
  });

  it("TimeWren læser kun TIMEWREN_OIDC_*", () => {
    expect(oidcSettings("timewren", FULL)).toBeNull();
    expect(
      oidcSettings("timewren", {
        TIMEWREN_OIDC_DISCOVERY_URL: DISCOVERY,
        TIMEWREN_OIDC_CLIENT_ID: "tw",
        TIMEWREN_OIDC_CLIENT_SECRET: "tw-secret",
      })?.clientId,
    ).toBe("tw");
  });
});

describe("parseOidcScopes", () => {
  it("deler på mellemrum og komma og tilføjer altid openid", () => {
    expect(parseOidcScopes(undefined)).toEqual(["openid", "profile", "email"]);
    expect(parseOidcScopes("  ")).toEqual(["openid", "profile", "email"]);
    expect(parseOidcScopes("profile,email")).toEqual([
      "openid",
      "profile",
      "email",
    ]);
  });
});

describe("oidcGenericOAuthConfig", () => {
  it("verificerer altid id_tokenet og bruger PKCE", () => {
    const settings = oidcSettings("timetrack", FULL);
    if (!settings) throw new Error("expected settings");
    expect(oidcGenericOAuthConfig(settings)).toEqual({
      providerId: OIDC_PROVIDER_ID,
      name: OIDC_DEFAULT_NAME,
      discoveryUrl: DISCOVERY,
      requireIdTokenVerification: true,
      clientId: "timewren",
      clientSecret: "s3cret",
      scopes: ["openid", "profile", "email"],
      pkce: true,
      disableProviderLogout: true,
    });
  });
});
