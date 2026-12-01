// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const t = (key: string) => key;
    t.has = () => true;
    return t;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { EInvoiceDownload } = await import("../EInvoiceDownload");

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<EInvoiceDownload invoiceId="inv-1" />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function trigger() {
  return container.querySelector<HTMLButtonElement>(
    'button[aria-haspopup="menu"]',
  ) as HTMLButtonElement;
}

function items() {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ];
}

function press(target: Element, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

describe("EInvoiceDownload format menu (keyboard)", () => {
  it("moves focus into the menu when it opens", () => {
    act(() => trigger().click());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(items()[0]);
  });

  it("opens with arrow down and walks the items with the arrow keys", () => {
    press(trigger(), "ArrowDown");
    const [peppol, oioubl] = items();
    expect(document.activeElement).toBe(peppol);
    press(peppol, "ArrowDown");
    expect(document.activeElement).toBe(oioubl);
    // Wraps around, both ways.
    press(oioubl, "ArrowDown");
    expect(document.activeElement).toBe(peppol);
    press(peppol, "ArrowUp");
    expect(document.activeElement).toBe(oioubl);
    press(oioubl, "Home");
    expect(document.activeElement).toBe(peppol);
    press(peppol, "End");
    expect(document.activeElement).toBe(oioubl);
  });

  it("closes on Escape and returns focus to the button", () => {
    act(() => trigger().click());
    press(items()[0], "Escape");
    expect(items()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger());
  });

  it("returns focus to the button when an item is chosen, also while downloading", async () => {
    let finish: (r: Response) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      act(() => trigger().click());
      act(() => items()[1].click());
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/invoices/inv-1/einvoice?format=oioubl",
      );
      expect(items()).toHaveLength(0);
      // Busy, but still focusable: focus is not lost to <body>.
      expect(trigger().getAttribute("aria-disabled")).toBe("true");
      expect(trigger().disabled).toBe(false);
      expect(document.activeElement).toBe(trigger());
      // A click while busy does not open the menu.
      act(() => trigger().click());
      expect(items()).toHaveLength(0);
      await act(async () => {
        finish(new Response("", { status: 500 }));
      });
      expect(trigger().getAttribute("aria-disabled")).toBeNull();
      expect(document.activeElement).toBe(trigger());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
