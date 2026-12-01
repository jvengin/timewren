"use client";

import { useTranslations } from "next-intl";
import { trpc } from "@/providers/trpc-provider";

const colors = {
  green: "bg-green-100 text-green-800",
  amber: "bg-amber-100 text-amber-900",
  red: "bg-red-100 text-red-800",
  off: "bg-gray-100 text-gray-700",
  info: "bg-blue-50 text-blue-800",
};

export function StatusNowCard() {
  const t = useTranslations("adminMonitoring.statusNow");
  const { data, isError } = trpc.admin.getStatusNow.useQuery(undefined, {
    refetchInterval: 60_000,
  });

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-gray-900">{t("title")}</h2>
        {data && !isError && (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${colors[data.overall]}`}
          >
            {t(data.overall)}
          </span>
        )}
      </div>
      {!data || isError ? (
        <p className="mt-2 text-sm text-gray-600" role="status">
          {t(isError ? "unavailable" : "loading")}
        </p>
      ) : (
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(data.signals) as (keyof typeof data.signals)[]).map(
            (signal) => {
              const status = data.signals[signal];
              const details =
                signal === "electric" || status === "off"
                  ? null
                  : t(`${signal}.details`, data.counts);
              return (
                <div
                  key={signal}
                  className="rounded-md border border-gray-200 p-3"
                >
                  <dt className="font-medium text-gray-900">
                    {t(`${signal}.label`)}
                  </dt>
                  <dd className="mt-1 flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${colors[status]}`}
                    >
                      {t(status)}
                    </span>
                    {details && (
                      <span className="text-gray-600">{details}</span>
                    )}
                  </dd>
                </div>
              );
            },
          )}
        </dl>
      )}
    </section>
  );
}
