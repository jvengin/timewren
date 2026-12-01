// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

const { MobileActionsSheet } = await import("../MobileActionsSheet");

/**
 * Arket ligger direkte i body (portal), ikke i topbjælkens sticky stacking
 * context, så sidens sticky overskrifter og bundmenuen ikke dækker det.
 */
describe("MobileActionsSheet", () => {
  let host: HTMLElement;
  let root: Root;
  const onClose = vi.fn();

  function render(isOpen: boolean, close: () => void = onClose) {
    act(() => {
      root.render(
        createElement(MobileActionsSheet, {
          isOpen,
          onClose: close,
          description: "",
          onDescriptionChange: () => {},
          onOpenAddTime: () => {},
          onOpenRecentTasks: () => {},
          onOpenQuickActions: () => {},
          onSave: () => {},
          elapsedTime: 0,
          isRunning: false,
          canSave: false,
          activitySlot: createElement("select", { id: "mobile-activity" }),
        }),
      );
    });
  }

  beforeEach(() => {
    onClose.mockReset();
    host = document.createElement("div");
    host.className = "sticky z-10";
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("tegnes i body, uden for værtens stacking context", () => {
    render(true);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.parentElement).toBe(document.body);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(dialog?.querySelector("#mobile-activity")).not.toBeNull();
  });

  it("giver fokus tilbage til knappen, der åbnede arket", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    render(true);
    (document.querySelector("#mobile-activity") as HTMLElement).focus();
    render(false);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("en ny onClose fra forælderen (timeren tegnes hvert sekund) flytter ikke fokus", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    render(true);
    const select = document.querySelector("#mobile-activity") as HTMLElement;
    select.focus();
    render(true, () => {});
    expect(document.activeElement).toBe(select);
    trigger.remove();
  });

  it("lukker stadig på Escape og fjernes fra body", () => {
    render(true);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalled();
    render(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
