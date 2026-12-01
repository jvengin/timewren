import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { users } from "@/lib/db/schema";
import { redactUserSecrets, USER_SECRET_COLUMNS } from "./user-export";

describe("redactUserSecrets", () => {
  it("removes every credential and reports which are set", () => {
    const out = redactUserSecrets({
      id: "u1",
      name: "x",
      billyApiKey: "enc:abc",
      dineroApiKey: null,
      dineroRefreshToken: "enc:r",
      economicAppSecretToken: null,
      economicAgreementGrantToken: null,
      timeopsApiKey: null,
      aiApiKey: "enc:k",
    });
    for (const column of USER_SECRET_COLUMNS) {
      expect(out).not.toHaveProperty(column);
    }
    expect(JSON.stringify(out)).not.toContain("enc:");
    expect(out.credentialsConfigured.billyApiKey).toBe(true);
    expect(out.credentialsConfigured.dineroApiKey).toBe(false);
    expect(out.credentialsConfigured.aiApiKey).toBe(true);
    expect(out.id).toBe("u1");
  });

  it("covers every key/token/secret column on the users table", () => {
    const suspicious = Object.keys(getTableColumns(users)).filter((name) =>
      /(ApiKey|Token|Secret)$/.test(name),
    );
    expect(suspicious.sort()).toEqual([...USER_SECRET_COLUMNS].sort());
  });
});
