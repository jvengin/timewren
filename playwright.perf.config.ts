// Interaction measurements (#1360), not part of the e2e suite. Runs against a
// server that is already up (a production build), see
// docs/performance/2026-11-28-react-compiler.md.
import { defineConfig, devices } from "@playwright/test";
import { CONSENT_STATE } from "./tests/e2e/consent";

export default defineConfig({
  testDir: "./tests/perf",
  testMatch: /\.perf\.ts$/,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 15 * 60 * 1000,
  expect: { timeout: 20 * 1000 },
  use: {
    baseURL: process.env.PERF_BASE_URL ?? "http://localhost:3000",
    locale: "da-DK",
    storageState: CONSENT_STATE,
    ...devices["Desktop Chrome"],
  },
});
