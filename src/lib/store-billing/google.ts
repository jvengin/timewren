import { importPKCS8, SignJWT } from "jose";
import { STORE_APP_ID } from "./products";
import type { GooglePurchaseData } from "./state";

/**
 * Google Play Developer API (purchases.subscriptionsv2.get + acknowledge) med
 * en servicekonto. Rene fetch-kald med et selvsigneret JWT (jose er allerede
 * en afhængighed) i stedet for hele googleapis-klienten. Injicerbar til tests.
 */
export interface GooglePlayClient {
  /**
   * `packageName` er appen, købet kommer fra, når den er kendt (RTDN bærer
   * den, og appen kan sende den). Uden den slås købet op mod de tilladte
   * pakker i rækkefølge.
   */
  getSubscription(
    purchaseToken: string,
    packageName?: string,
  ): Promise<GooglePurchaseData>;
  acknowledge(
    productId: string,
    purchaseToken: string,
    packageName?: string,
  ): Promise<void>;
}

/** Købet findes ikke hos Google (ugyldigt eller andet package-navn). */
export class GooglePlayPurchaseNotFoundError extends Error {
  constructor() {
    super("Købet blev ikke fundet hos Google Play");
    this.name = "GooglePlayPurchaseNotFoundError";
  }
}

const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3";
/**
 * Et hængende kald må ikke blokere tRPC-kaldet, Pub/Sub-webhooken eller
 * sweep-cronens løkke. Abort-fejlen behandles som enhver anden forbigående
 * fejl (500 til Pub/Sub, googleFailed i sweepet).
 */
const GOOGLE_TIMEOUT_MS = 15_000;

/**
 * De Play-apps serveren tager imod køb og notifikationer fra. Den gamle
 * Android-app (`dk.timetrack.app`, personlig Mahope-konto) og den nye
 * (`dk.mahoje.timetrack`, Mahoje-kontoen) har samme abonnements-id'er, så
 * begge kan stå her. `GOOGLE_PLAY_PACKAGE_NAMES` er en kommasepareret liste
 * (rækkefølgen er rækkefølgen af opslag); den ældre `GOOGLE_PLAY_PACKAGE_NAME`
 * virker stadig og lægges til. Er ingen af dem sat, er det kun
 * `dk.timetrack.app`, som før. Servicekontoen skal have adgang til økonomi og
 * ordrer i hver Play-konto, en app ligger på.
 */
export function googlePlayPackageNames(): string[] {
  const names = [
    ...(process.env.GOOGLE_PLAY_PACKAGE_NAMES ?? "").split(","),
    process.env.GOOGLE_PLAY_PACKAGE_NAME ?? "",
  ]
    .map((name) => name.trim())
    .filter(Boolean);
  const unique = [...new Set(names)];
  return unique.length > 0 ? unique : [STORE_APP_ID];
}

export function isAllowedGooglePlayPackage(
  packageName: string | null | undefined,
): boolean {
  return !!packageName && googlePlayPackageNames().includes(packageName);
}

/** Hvor mange token → pakke-opslag klienten husker (et købs pakke ændres aldrig). */
const PACKAGE_MEMORY_LIMIT = 1_000;

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function readServiceAccount(): ServiceAccount {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON er ikke sat");
  }
  const parsed = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  if (!parsed?.client_email || !parsed?.private_key) {
    throw new Error(
      "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON mangler client_email/private_key",
    );
  }
  return parsed as ServiceAccount;
}

export function createGooglePlayClient(
  fetchImpl: typeof fetch = fetch,
): GooglePlayClient {
  let cached: { token: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const sa = readServiceAccount();
    const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
    const key = await importPKCS8(sa.private_key, "RS256");
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(sa.client_email)
      .setAudience(tokenUri)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const res = await fetchImpl(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Google OAuth-token fejlede (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {
      access_token: string;
      expires_in?: number;
    };
    cached = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    };
    return json.access_token;
  }

  /** token → pakke, husket fra opslaget, så acknowledge rammer den rigtige app. */
  const packageOfToken = new Map<string, string>();
  function rememberPackage(token: string, name: string) {
    packageOfToken.delete(token);
    packageOfToken.set(token, name);
    if (packageOfToken.size > PACKAGE_MEMORY_LIMIT) {
      const oldest = packageOfToken.keys().next().value;
      if (oldest !== undefined) packageOfToken.delete(oldest);
    }
  }

  /**
   * De pakker, et køb skal prøves mod, i rækkefølge. Et angivet pakkenavn
   * giver kun den ene (tom liste, hvis den ikke er tilladt); ellers den pakke
   * købet allerede er set i, ellers alle tilladte.
   */
  function packagesToTry(token: string, packageName?: string): string[] {
    const allowed = googlePlayPackageNames();
    if (packageName) return allowed.includes(packageName) ? [packageName] : [];
    const known = packageOfToken.get(token);
    return known && allowed.includes(known) ? [known] : allowed;
  }

  /** 400/404/410: ugyldigt eller ukendt token (i denne app), ikke en forbigående fejl. */
  const isUnknownToken = (status: number) =>
    status === 400 || status === 404 || status === 410;

  return {
    async getSubscription(purchaseToken, packageName) {
      const packages = packagesToTry(purchaseToken, packageName);
      if (packages.length === 0) throw new GooglePlayPurchaseNotFoundError();
      const authorization = `Bearer ${await accessToken()}`;
      // Købet hører til én af appene. Et opslag mod en anden app giver
      // 400/404/410 og er ufarligt; en anden fejl (fx 403 uden adgang til den
      // ene app, 5xx) huskes og kastes først, når ingen pakke kendte købet,
      // så en forbigående fejl aldrig bliver til "ukendt køb".
      let failure: Error | null = null;
      for (const name of packages) {
        const res = await fetchImpl(
          `${API}/applications/${encodeURIComponent(name)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`,
          {
            headers: { Authorization: authorization },
            signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
          },
        );
        if (isUnknownToken(res.status)) continue;
        if (!res.ok) {
          failure ??= new Error(
            `Google Play subscriptionsv2.get fejlede (HTTP ${res.status})`,
          );
          continue;
        }
        rememberPackage(purchaseToken, name);
        return (await res.json()) as GooglePurchaseData;
      }
      if (failure) throw failure;
      throw new GooglePlayPurchaseNotFoundError();
    },

    async acknowledge(productId, purchaseToken, packageName) {
      const packages = packagesToTry(purchaseToken, packageName);
      if (packages.length === 0) {
        throw new Error(
          `Google Play acknowledge: pakken ${packageName} er ikke tilladt`,
        );
      }
      const authorization = `Bearer ${await accessToken()}`;
      let failure: Error | null = null;
      let unknownToken: Error | null = null;
      for (const name of packages) {
        const res = await fetchImpl(
          `${API}/applications/${encodeURIComponent(name)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
          {
            method: "POST",
            headers: {
              Authorization: authorization,
              "Content-Type": "application/json",
            },
            body: "{}",
            signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
          },
        );
        if (res.ok) {
          rememberPackage(purchaseToken, name);
          return;
        }
        const error = new Error(
          `Google Play acknowledge fejlede (HTTP ${res.status})`,
        );
        if (isUnknownToken(res.status)) unknownToken = error;
        else failure ??= error;
      }
      throw failure ?? unknownToken;
    },
  };
}

let instance: GooglePlayClient | null = null;

export function getGooglePlayClient(): GooglePlayClient {
  instance ??= createGooglePlayClient();
  return instance;
}

/** Kun til tests. */
export function setGooglePlayClientForTests(c: GooglePlayClient | null) {
  instance = c;
}
