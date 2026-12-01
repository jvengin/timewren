import { describe, expect, it } from "vitest";
import {
  assertDiscordWebhookUrl,
  discordWebhookStatus,
  isDiscordWebhookUrl,
  maskDiscordWebhookUrl,
} from "../discord-webhook-url";

const VALID = "https://discord.com/api/webhooks/123456789012345678/abc_DEF-123";

describe("isDiscordWebhookUrl", () => {
  it.each([
    VALID,
    "https://discordapp.com/api/webhooks/123456789012345678/abc",
    "https://DISCORD.com/api/webhooks/1/abc/",
    `  ${VALID}  `,
  ])("accepts %s", (url) => {
    expect(isDiscordWebhookUrl(url)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["null", null],
    ["not a URL", "discord.com/api/webhooks/1/abc"],
    ["http", "http://discord.com/api/webhooks/1/abc"],
    ["other host", "https://example.com/api/webhooks/1/abc"],
    ["internal host", "http://169.254.169.254/latest/meta-data"],
    ["localhost", "https://localhost/api/webhooks/1/abc"],
    ["subdomain lookalike", "https://discord.com.evil.test/api/webhooks/1/abc"],
    ["suffix lookalike", "https://evildiscord.com/api/webhooks/1/abc"],
    ["subdomain", "https://canary.discord.com/api/webhooks/1/abc"],
    ["userinfo", "https://discord.com@evil.test/api/webhooks/1/abc"],
    ["credentials", "https://user:pw@discord.com/api/webhooks/1/abc"],
    ["port", "https://discord.com:8443/api/webhooks/1/abc"],
    ["other path", "https://discord.com/api/v10/users/@me"],
    ["missing token", "https://discord.com/api/webhooks/1"],
    ["path traversal", "https://discord.com/api/webhooks/1/../../users"],
    ["non-numeric id", "https://discord.com/api/webhooks/abc/def"],
    ["slack", "https://hooks.slack.com/services/T/B/x"],
  ])("rejects %s", (_label, url) => {
    expect(isDiscordWebhookUrl(url)).toBe(false);
  });
});

describe("assertDiscordWebhookUrl", () => {
  it("throws for another host", () => {
    expect(() => assertDiscordWebhookUrl("https://example.com/x")).toThrow();
  });

  it("passes a Discord webhook", () => {
    expect(() => assertDiscordWebhookUrl(VALID)).not.toThrow();
  });
});

describe("discordWebhookStatus", () => {
  it("reports nothing configured", () => {
    expect(discordWebhookStatus("", undefined)).toEqual({
      configured: false,
      masked: null,
      source: null,
    });
  });

  it("prefers the admin setting and masks it", () => {
    const status = discordWebhookStatus(
      VALID,
      "https://discord.com/api/webhooks/9/env",
    );
    expect(status.configured).toBe(true);
    expect(status.source).toBe("settings");
    expect(status.masked).not.toContain("abc_DEF-123");
  });

  it("falls back to env without echoing it", () => {
    expect(discordWebhookStatus(null, VALID)).toEqual({
      configured: true,
      masked: "https://discord.com/api/webhooks/1234…5678/••••",
      source: "env",
    });
  });
});

describe("maskDiscordWebhookUrl", () => {
  it("never contains the token", () => {
    const masked = maskDiscordWebhookUrl(VALID);
    expect(masked).not.toContain("abc_DEF-123");
    expect(masked).toBe("https://discord.com/api/webhooks/1234…5678/••••");
  });

  it("hides short ids completely", () => {
    expect(
      maskDiscordWebhookUrl("https://discord.com/api/webhooks/12/secret"),
    ).toBe("https://discord.com/api/webhooks/…/••••");
  });

  it("masks a stored value that is not a Discord webhook completely", () => {
    expect(maskDiscordWebhookUrl("https://example.com/hook?token=x")).toBe(
      "••••",
    );
  });
});
