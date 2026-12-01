// Interaction measurements for the React Compiler spike (#1360).
//
// Signs up a fresh account, creates a client, project and time entry, then
// measures three interactions under 4x CPU throttling:
//   start/pause the timer (timer bar), edit an entry's hours (Time page) and
//   drag a widget (Overblik). For each repetition it records React commits,
//   rendered components (tests/perf/react-hook.js), the longest event
//   (INP proxy) and the blocking time of long tasks (TBT proxy).
// Results go to PERF_OUT as JSON. How to run: docs/performance/2026-11-28-react-compiler.md.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  expect,
  generateUniqueName,
  pickComboboxOption,
  signUpAndOnboard,
  test,
} from "../e2e/helpers";

const REPS = Number(process.env.PERF_REPS || 5);
const SETTLE_MS = 1500;

type Sample = {
  commits: number;
  renders: number;
  maxEvent: number;
  blocking: number;
  top: [string, number][];
};

declare global {
  interface Window {
    __ttReactStats: {
      commits: number;
      renders: number;
      byName: Record<string, number>;
    };
    __ttResetReactStats: () => void;
    __ttPerf: { maxEvent: number; blocking: number };
    __ttResetPerf: () => void;
  }
}

async function measure(page: Page, action: () => Promise<void>) {
  await page.evaluate(() => {
    window.__ttResetReactStats();
    window.__ttResetPerf();
  });
  await action();
  await page.waitForTimeout(SETTLE_MS);
  return page.evaluate((): Sample => {
    const s = window.__ttReactStats;
    const top = Object.entries(s.byName)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    return {
      commits: s.commits,
      renders: s.renders,
      maxEvent: window.__ttPerf.maxEvent,
      blocking: window.__ttPerf.blocking,
      top,
    };
  });
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);
}

test("React interactions", async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await page.addInitScript({ path: join(__dirname, "react-hook.js") });

  await signUpAndOnboard(page, "Perf 1360");
  const clientName = generateUniqueName("Kunde");
  await page.goto("/dashboard/clients/new");
  await page.getByLabel("Navn *").fill(clientName);
  await page.getByLabel("Standardtimepris (kr)").fill("850");
  await page.getByRole("button", { name: "Gem kunde" }).click();
  await expect(page).not.toHaveURL(/\/clients\/new/);
  await page.goto("/dashboard/projects/new");
  await pickComboboxOption(page, "Vælg kunde", clientName);
  await page.getByLabel("Projektnavn *").fill(generateUniqueName("Projekt"));
  await page.getByRole("button", { name: "Gem projekt" }).click();
  await expect(page).not.toHaveURL(/\/projects\/new/);
  for (let i = 0; i < 3; i++) {
    await page.goto("/dashboard/time/new");
    await pickComboboxOption(page, "Vælg kunde", clientName);
    await page.getByLabel("Beskrivelse *").fill(generateUniqueName("Arbejde"));
    await page.getByLabel("Timer *").fill("2");
    await page.getByRole("button", { name: "Gem post" }).click();
    await expect(page).not.toHaveURL(/\/time\/new/);
  }

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const results: Record<string, Sample[]> = {
    timerStartPause: [],
    editEntry: [],
    dragWidget: [],
  };

  // 1. Timer: start, then pause (both measured, alternating)
  await page.goto("/dashboard");
  await settle(page);
  for (let i = 0; i < REPS; i++) {
    const start = page.getByTestId("timer-start");
    results.timerStartPause.push(await measure(page, () => start.click()));
    const pause = page.getByRole("button", { name: "Pause timer" });
    results.timerStartPause.push(await measure(page, () => pause.click()));
  }

  // 2. Edit an entry's hours inline on the Time page
  await page.goto("/dashboard/time");
  await settle(page);
  for (let i = 0; i < REPS; i++) {
    results.editEntry.push(
      await measure(page, async () => {
        await page
          .getByTitle("Klik for at redigere")
          .filter({ hasText: /^\s*\d+:\d{2}\s*$/ })
          .first()
          .click();
        const input = page.locator('input[type="number"][step="0.25"]');
        await input.fill(i % 2 ? "2" : "2.5");
        await input.press("Enter");
      }),
    );
  }

  // 3. Drag a widget on Overblik in edit mode
  await page.goto("/dashboard/overblik");
  await settle(page);
  await page.getByRole("button", { name: "Rediger dashboard" }).click();
  await page.waitForTimeout(500);
  for (let i = 0; i < REPS; i++) {
    const item = page.locator(".react-grid-item").first();
    const box = await item.boundingBox();
    if (!box) throw new Error("no widget to drag");
    const x = box.x + box.width / 2;
    const y = box.y + 20;
    const dx = i % 2 ? -240 : 240;
    results.dragWidget.push(
      await measure(page, async () => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx / 2, y, { steps: 5 });
        await page.mouse.move(x + dx, y, { steps: 5 });
        await page.mouse.up();
      }),
    );
  }

  const out = process.env.PERF_OUT;
  if (out) writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
});
