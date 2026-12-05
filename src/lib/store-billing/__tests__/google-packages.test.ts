/**
 * Play-køb fra både den gamle Android-app (`dk.timetrack.app`, personlig
 * Mahope-konto) og den nye (`dk.mahoje.timetrack`, Mahoje-kontoen). De to apps
 * har samme abonnements-id'er (`privat`, `solo`, basisplanerne `monthly` og
 * `yearly`), så serveren må kunne slå et køb op mod begge pakker, og RTDN må
 * acceptere begge pakkenavne, men aldrig et tredje.
 *
 * Alt her kører uden database. Bindingen til rækken testes mod Postgres i
 * store-billing.integration.test.ts. Den uændrede gamle vej (ét pakkenavn) er
 * desuden dækket af de eksisterende tests i verifiers.test.ts.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@/lib/notifications/admin", () => ({ notifyAdmin: vi.fn() }));

import {
  createGooglePlayClient,
  type GooglePlayClient,
  GooglePlayPurchaseNotFoundError,
  googlePlayPackageNames,
  isAllowedGooglePlayPackage,
} from "../google";
import { handleGooglePlayNotification, verifyGooglePurchase } from "../service";

const OLD_PKG = "dk.timetrack.app";
const NEW_PKG = "dk.mahoje.timetrack";
const API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3";

const envBefore = { ...process.env };

function clearPackageEnv() {
  delete process.env.GOOGLE_PLAY_PACKAGE_NAME;
  delete process.env.GOOGLE_PLAY_PACKAGE_NAMES;
}

beforeEach(clearPackageEnv);
afterEach(() => {
  process.env = { ...envBefore };
});

describe("tilladte Play-pakkenavne", () => {
  it("uden miljøvariabler er den gamle app den eneste tilladte (uændret adfærd)", () => {
    expect(googlePlayPackageNames()).toEqual([OLD_PKG]);
    expect(isAllowedGooglePlayPackage(OLD_PKG)).toBe(true);
    expect(isAllowedGooglePlayPackage(NEW_PKG)).toBe(false);
  });

  it("den gamle variabel alene virker som før", () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAME = NEW_PKG;
    expect(googlePlayPackageNames()).toEqual([NEW_PKG]);
    expect(isAllowedGooglePlayPackage(OLD_PKG)).toBe(false);
  });

  it("den nye variabel er en kommasepareret liste, trimmet og uden tomme navne", () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = ` ${OLD_PKG} , ${NEW_PKG},, `;
    expect(googlePlayPackageNames()).toEqual([OLD_PKG, NEW_PKG]);
    expect(isAllowedGooglePlayPackage(NEW_PKG)).toBe(true);
    expect(isAllowedGooglePlayPackage("dk.andet.app")).toBe(false);
    expect(isAllowedGooglePlayPackage("")).toBe(false);
    expect(isAllowedGooglePlayPackage(undefined)).toBe(false);
    expect(isAllowedGooglePlayPackage(null)).toBe(false);
  });

  it("begge variabler lægges sammen uden dubletter, listen først", () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = NEW_PKG;
    process.env.GOOGLE_PLAY_PACKAGE_NAME = OLD_PKG;
    expect(googlePlayPackageNames()).toEqual([NEW_PKG, OLD_PKG]);
    process.env.GOOGLE_PLAY_PACKAGE_NAME = NEW_PKG;
    expect(googlePlayPackageNames()).toEqual([NEW_PKG]);
  });

  it("en tom liste falder tilbage til den gamle app", () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = " , ,";
    expect(googlePlayPackageNames()).toEqual([OLD_PKG]);
  });
});

describe("Google Play-klienten med to apps", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const ACTIVE = { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE" };

  /** Svar pr. pakkenavn (match på URL'en), så rækkefølgen af kald er ligegyldig. */
  function setup(byPackage: Record<string, number | object>) {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = Buffer.from(
      JSON.stringify({
        client_email: "billing@timetrack.iam.gserviceaccount.com",
        private_key: pem,
      }),
    ).toString("base64");
    const apiCalls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("https://oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "at-1", expires_in: 3600 }),
          { status: 200 },
        );
      }
      apiCalls.push(`${init?.method ?? "GET"} ${u.replace(API_BASE, "")}`);
      const pkg = Object.keys(byPackage).find((p) =>
        u.includes(`/applications/${p}/`),
      );
      const answer = pkg ? byPackage[pkg] : 404;
      return typeof answer === "number"
        ? new Response(null, { status: answer })
        : new Response(JSON.stringify(answer), { status: 200 });
    }) as unknown as typeof fetch;
    return { client: createGooglePlayClient(fetchImpl), apiCalls };
  }

  it("regression: et køb fra den gamle app slås op mod den gamle app med ét kald", async () => {
    const { client, apiCalls } = setup({ [OLD_PKG]: ACTIVE, [NEW_PKG]: 400 });
    await expect(client.getSubscription("tok-gammel")).resolves.toEqual(ACTIVE);
    await client.acknowledge("solo", "tok-gammel");
    expect(apiCalls).toEqual([
      `GET /applications/${OLD_PKG}/purchases/subscriptionsv2/tokens/tok-gammel`,
      `POST /applications/${OLD_PKG}/purchases/subscriptions/solo/tokens/tok-gammel:acknowledge`,
    ]);
  });

  it("et køb fra den nye app findes via det andet pakkenavn og acknowledges dér", async () => {
    const { client, apiCalls } = setup({ [OLD_PKG]: 400, [NEW_PKG]: ACTIVE });
    await expect(client.getSubscription("tok-ny")).resolves.toEqual(ACTIVE);
    await client.acknowledge("privat", "tok-ny");
    expect(apiCalls).toEqual([
      `GET /applications/${OLD_PKG}/purchases/subscriptionsv2/tokens/tok-ny`,
      `GET /applications/${NEW_PKG}/purchases/subscriptionsv2/tokens/tok-ny`,
      `POST /applications/${NEW_PKG}/purchases/subscriptions/privat/tokens/tok-ny:acknowledge`,
    ]);
  });

  it("et angivet pakkenavn slår kun op mod den pakke", async () => {
    const { client, apiCalls } = setup({
      [OLD_PKG]: ACTIVE,
      [NEW_PKG]: ACTIVE,
    });
    await client.getSubscription("tok-1", NEW_PKG);
    await client.acknowledge("solo", "tok-2", NEW_PKG);
    expect(apiCalls).toEqual([
      `GET /applications/${NEW_PKG}/purchases/subscriptionsv2/tokens/tok-1`,
      `POST /applications/${NEW_PKG}/purchases/subscriptions/solo/tokens/tok-2:acknowledge`,
    ]);
  });

  it("et ukendt pakkenavn afvises uden at kalde Google", async () => {
    const { client, apiCalls } = setup({ [OLD_PKG]: ACTIVE });
    await expect(
      client.getSubscription("tok", "dk.andet.app"),
    ).rejects.toBeInstanceOf(GooglePlayPurchaseNotFoundError);
    await expect(
      client.acknowledge("solo", "tok", "dk.andet.app"),
    ).rejects.toThrow(/dk\.andet\.app/);
    expect(apiCalls).toEqual([]);
  });

  it("findes købet i ingen af appene, er det ukendt", async () => {
    const { client } = setup({ [OLD_PKG]: 400, [NEW_PKG]: 410 });
    await expect(client.getSubscription("tok-x")).rejects.toBeInstanceOf(
      GooglePlayPurchaseNotFoundError,
    );
  });

  it("en forbigående fejl hos en pakke skjules ikke som ukendt køb", async () => {
    const { client } = setup({ [OLD_PKG]: 503, [NEW_PKG]: 400 });
    await expect(client.getSubscription("tok-y")).rejects.toThrow(/HTTP 503/);
  });

  it("manglende adgang til den nye app (403) rammer ikke den gamle, og giver en fejl frem for ukendt køb", async () => {
    const gammel = setup({ [OLD_PKG]: ACTIVE, [NEW_PKG]: 403 });
    await expect(gammel.client.getSubscription("tok-gammel")).resolves.toEqual(
      ACTIVE,
    );
    const ny = setup({ [OLD_PKG]: 400, [NEW_PKG]: 403 });
    await expect(ny.client.getSubscription("tok-ny")).rejects.toThrow(
      /HTTP 403/,
    );
  });

  it("acknowledge uden kendt pakke prøver pakkerne i rækkefølge", async () => {
    const { client, apiCalls } = setup({ [OLD_PKG]: 404, [NEW_PKG]: {} });
    await client.acknowledge("solo", "tok-z");
    expect(apiCalls).toEqual([
      `POST /applications/${OLD_PKG}/purchases/subscriptions/solo/tokens/tok-z:acknowledge`,
      `POST /applications/${NEW_PKG}/purchases/subscriptions/solo/tokens/tok-z:acknowledge`,
    ]);
  });
});

describe("RTDN og kvittering med to apps (uden database)", () => {
  const notFound = new GooglePlayPurchaseNotFoundError();

  function fakeClient() {
    const calls: Array<[string, string | undefined]> = [];
    const client: GooglePlayClient = {
      getSubscription: async (token, packageName) => {
        calls.push([token, packageName]);
        throw notFound;
      },
      acknowledge: async () => {},
    };
    return { client, calls };
  }

  /** Uden messageId røres databasen ikke (ingen dublet-tjek, intet event-spor). */
  function rtdn(notification: object) {
    return {
      message: {
        data: Buffer.from(JSON.stringify(notification)).toString("base64"),
      },
    };
  }
  const db = {} as never;

  it("RTDN fra den gamle app accepteres som før", async () => {
    const { client } = fakeClient();
    const r = await handleGooglePlayNotification(
      db,
      rtdn({ packageName: OLD_PKG, testNotification: { version: "1.0" } }),
      client,
    );
    expect(r.outcome).toBe("test");
  });

  it("RTDN fra den nye app ignoreres, før den er tilladt (standard uændret)", async () => {
    const { client } = fakeClient();
    const r = await handleGooglePlayNotification(
      db,
      rtdn({ packageName: NEW_PKG, testNotification: { version: "1.0" } }),
      client,
    );
    expect(r.outcome).toBe("ignored_wrong_package");
  });

  it("RTDN fra den nye app accepteres, når pakken er på listen", async () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    const { client } = fakeClient();
    const r = await handleGooglePlayNotification(
      db,
      rtdn({ packageName: NEW_PKG, testNotification: { version: "1.0" } }),
      client,
    );
    expect(r.outcome).toBe("test");
  });

  it("RTDN fra en tredje app ignoreres, også med begge på listen", async () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    const { client, calls } = fakeClient();
    for (const packageName of ["dk.andet.app", "", undefined]) {
      const r = await handleGooglePlayNotification(
        db,
        rtdn({
          packageName,
          subscriptionNotification: {
            notificationType: 2,
            purchaseToken: "tok-fremmed",
          },
        }),
        client,
      );
      expect(r.outcome).toBe("ignored_wrong_package");
    }
    expect(calls).toEqual([]);
  });

  it("RTDN slår købet op mod den pakke, notifikationen kommer fra", async () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    const { client, calls } = fakeClient();
    for (const packageName of [NEW_PKG, OLD_PKG]) {
      const r = await handleGooglePlayNotification(
        db,
        rtdn({
          packageName,
          subscriptionNotification: {
            notificationType: 2,
            purchaseToken: `tok-${packageName}`,
          },
        }),
        client,
      );
      expect(r.outcome).toBe("unknown_purchase");
    }
    expect(calls).toEqual([
      [`tok-${NEW_PKG}`, NEW_PKG],
      [`tok-${OLD_PKG}`, OLD_PKG],
    ]);
  });

  it("verifyGoogle afviser et ukendt pakkenavn uden at kalde Google", async () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    const { client, calls } = fakeClient();
    await expect(
      verifyGooglePurchase(db, {
        userId: "u1",
        orgId: "o1",
        productId: "privat",
        purchaseToken: "tok",
        packageName: "dk.andet.app",
        client,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(calls).toEqual([]);
  });

  it("verifyGoogle uden pakkenavn (gammel app) slår op uden hint, som før", async () => {
    const { client, calls } = fakeClient();
    await expect(
      verifyGooglePurchase(db, {
        userId: "u1",
        orgId: "o1",
        productId: "privat",
        purchaseToken: "tok",
        client,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(calls).toEqual([["tok", undefined]]);
  });

  it("verifyGoogle med den nye apps pakkenavn slår op mod netop den pakke", async () => {
    process.env.GOOGLE_PLAY_PACKAGE_NAMES = `${OLD_PKG},${NEW_PKG}`;
    const { client, calls } = fakeClient();
    await expect(
      verifyGooglePurchase(db, {
        userId: "u1",
        orgId: "o1",
        productId: "privat",
        purchaseToken: "tok",
        packageName: NEW_PKG,
        client,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(calls).toEqual([["tok", NEW_PKG]]);
  });
});
