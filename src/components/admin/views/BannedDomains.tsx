"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/Modal";
import { trpc } from "@/providers/trpc-provider";

const PAGE_SIZE = 25;

export function BannedDomains() {
  const t = useTranslations("adminShell");
  const common = useTranslations("common");
  const [page, setPage] = useState(0);
  const [domainToUnban, setDomainToUnban] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const { data, isLoading, isError } = trpc.admin.listBannedDomains.useQuery({
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });
  const unban = trpc.admin.unbanEmailDomain.useMutation({
    onSuccess: async () => {
      if (data?.domains.length === 1 && page > 0) setPage(page - 1);
      setDomainToUnban(null);
      toast.success(t("domainBans.unbanned"));
      await utils.admin.listBannedDomains.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold">{t("domainBans.title")}</h2>
      <div aria-live="polite" className="text-sm">
        {isLoading ? (
          <p>{common("loading")}</p>
        ) : isError ? (
          <p role="alert">{t("domainBans.loadError")}</p>
        ) : data?.domains.length ? (
          <ul className="divide-y divide-gray-200">
            {data.domains.map(({ domain, reason }) => (
              <li
                key={domain}
                className="flex items-center justify-between gap-4 py-2"
              >
                <div className="min-w-0 break-words">
                  <p className="font-medium">{domain}</p>
                  {reason && <p className="text-gray-600">{reason}</p>}
                </div>
                <button
                  type="button"
                  className="min-h-10 shrink-0 rounded-md border border-gray-300 px-3 hover:bg-gray-50"
                  onClick={() => setDomainToUnban(domain)}
                  aria-label={t("domainBans.confirm", { domain })}
                >
                  {t("domainBans.unban")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("domainBans.empty")}</p>
        )}
      </div>

      {(page > 0 || (data?.total ?? 0) > PAGE_SIZE) && (
        <div className="mt-3 flex justify-end gap-3 text-sm">
          <button
            type="button"
            className="min-h-10 rounded-md border px-3 disabled:opacity-50"
            disabled={page === 0 || isLoading}
            onClick={() => setPage(page - 1)}
          >
            {t("table.previous")}
          </button>
          <button
            type="button"
            className="min-h-10 rounded-md border px-3 disabled:opacity-50"
            disabled={!data || (page + 1) * PAGE_SIZE >= data.total}
            onClick={() => setPage(page + 1)}
          >
            {t("table.next")}
          </button>
        </div>
      )}

      <ConfirmDialog
        isOpen={domainToUnban !== null}
        onClose={() => {
          if (!unban.isPending) setDomainToUnban(null);
        }}
        onConfirm={() => {
          if (domainToUnban) unban.mutate({ domain: domainToUnban });
        }}
        title={t("domainBans.confirm", { domain: domainToUnban ?? "" })}
        confirmLabel={t("domainBans.unban")}
        isLoading={unban.isPending}
      />
    </section>
  );
}
