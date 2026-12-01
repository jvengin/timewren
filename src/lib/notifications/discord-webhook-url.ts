/**
 * Discord webhook URLs (#1378). Only real Discord webhooks are accepted, so a
 * saved or tested URL cannot make the server send requests to an arbitrary
 * host (SSRF). The token in the URL is a secret and is never sent back to the
 * browser; {@link maskDiscordWebhookUrl} shows enough to recognise it.
 */

const DISCORD_HOSTS = new Set(["discord.com", "discordapp.com"]);
const WEBHOOK_PATH = /^\/api\/webhooks\/(\d+)\/([\w-]+)\/?$/;

function parse(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

/**
 * True for `https://discord.com/api/webhooks/<id>/<token>` and the same on
 * `discordapp.com`. No other host, scheme, port or credentials.
 */
export function isDiscordWebhookUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const parsed = parse(url);
  if (!parsed) return false;
  return (
    parsed.protocol === "https:" &&
    DISCORD_HOSTS.has(parsed.hostname.toLowerCase()) &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    WEBHOOK_PATH.test(parsed.pathname)
  );
}

/** Throws unless {@link isDiscordWebhookUrl}; for the fetch call sites. */
export function assertDiscordWebhookUrl(url: string): void {
  if (!isDiscordWebhookUrl(url)) {
    throw new Error("Not a Discord webhook URL");
  }
}

export interface DiscordWebhookStatus {
  configured: boolean;
  /** Masked URL, or null when nothing is configured. */
  masked: string | null;
  /** Where the URL in use comes from; the admin setting wins over env. */
  source: "settings" | "env" | null;
}

/** What the admin settings page may see about the admin Discord webhook. */
export function discordWebhookStatus(
  stored: string | null | undefined,
  envValue: string | null | undefined,
): DiscordWebhookStatus {
  const url = stored || envValue || null;
  if (!url) return { configured: false, masked: null, source: null };
  return {
    configured: true,
    masked: maskDiscordWebhookUrl(url),
    source: stored ? "settings" : "env",
  };
}

/**
 * `https://discord.com/api/webhooks/1234…5678/••••` — host and part of the
 * webhook id, never the token. Anything that is not a Discord webhook URL
 * is masked completely.
 */
export function maskDiscordWebhookUrl(url: string): string {
  const parsed = isDiscordWebhookUrl(url) ? parse(url) : null;
  const match = parsed ? WEBHOOK_PATH.exec(parsed.pathname) : null;
  if (!parsed || !match) return "••••";
  const id = match[1];
  const shownId = id.length > 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : "…";
  return `https://${parsed.hostname}/api/webhooks/${shownId}/••••`;
}
