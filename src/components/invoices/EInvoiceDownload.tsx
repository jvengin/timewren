"use client";

import { ChevronDown, FileCode } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import type { EInvoiceFormat } from "@/lib/einvoice/render";

/**
 * "E-invoice (XML)" on an issued invoice (#1359): downloads the invoice as
 * Peppol BIS 3 or OIOUBL 2.1 from /api/invoices/[id]/einvoice. Nothing is
 * sent; when details are missing, the toast says exactly which ones.
 */
export function EInvoiceDownload({
  invoiceId,
  exportedTo,
  className,
}: {
  invoiceId: string;
  /**
   * The bookkeeping system the invoice was pushed to, if any. That system
   * may send its own e-invoice via Nemhandel, so the menu warns against
   * passing this file on as well (docs/integrations/einvoice.md).
   */
  exportedTo?: "Billy" | "Dinero" | "e-conomic" | null;
  className?: string;
}) {
  const t = useTranslations("invoices.einvoice");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  // ARIA menu: opening moves focus to the first item; arrow keys, Home and
  // End move between items; Tab closes the menu.
  useEffect(() => {
    if (open) itemRefs.current[0]?.focus();
  }, [open]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter(
      (item): item is HTMLButtonElement => item !== null,
    );
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (current + 1) % items.length;
    else if (event.key === "ArrowUp")
      next = (current - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Tab") setOpen(false);
    if (next !== null) {
      event.preventDefault();
      items[next]?.focus();
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const download = async (format: EInvoiceFormat) => {
    // Focus goes back to the trigger, which stays focusable while the
    // download runs (aria-disabled, not disabled), so a keyboard user is
    // not dropped at the start of the page when the menu item disappears.
    setOpen(false);
    buttonRef.current?.focus();
    setBusy(true);
    try {
      const response = await fetch(
        `/api/invoices/${invoiceId}/einvoice?format=${format}`,
      );
      if (response.status === 422) {
        const body = (await response.json()) as { issues?: string[] };
        const issues = (body.issues ?? []).map((issue) =>
          t.has(`issues.${issue}`) ? t(`issues.${issue}`) : issue,
        );
        toast.error(t("issuesTitle"), { description: issues.join(" ") });
        return;
      }
      if (!response.ok) {
        toast.error(t("failed"));
        return;
      }
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const fileName =
        /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${format}.xml`;
      const url = window.URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success(t("downloaded"));
    } catch (error) {
      console.error("E-invoice download error:", error);
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const options: { format: EInvoiceFormat; label: string; hint: string }[] = [
    { format: "peppol", label: t("peppol"), hint: t("peppolHint") },
    { format: "oioubl", label: t("oioubl"), hint: t("oioublHint") },
  ];

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => {
          if (!busy) setOpen((v) => !v);
        }}
        onKeyDown={(event) => {
          if (busy) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={className}
      >
        <FileCode className="h-4 w-4" aria-hidden="true" />
        {t("button")}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={t("menuLabel")}
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-20 mt-1 w-72 rounded-lg border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          {options.map((option, index) => (
            <button
              key={option.format}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => download(option.format)}
              className="flex w-full flex-col items-start rounded-md px-3 py-2 text-left hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none dark:hover:bg-gray-800 dark:focus-visible:bg-gray-800"
            >
              <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {option.label}
              </span>
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {option.hint}
              </span>
            </button>
          ))}
          <p className="border-t border-gray-100 px-3 pt-2 pb-1 text-xs text-gray-600 dark:border-gray-800 dark:text-gray-400">
            {t("note")}
          </p>
          {exportedTo && (
            <p className="px-3 pb-1 text-xs text-amber-800 dark:text-amber-300">
              {t("exportedNote", { provider: exportedTo })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
