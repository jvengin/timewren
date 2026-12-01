"use client";

import { CheckCircle2, MinusCircle, Server } from "lucide-react";
import { useTranslations } from "next-intl";
import { trpc } from "@/providers/trpc-provider";
import { InstanceOperations } from "./InstanceOperations";

/**
 * Settings → Instance: the deployed version and which services this instance
 * has configured. Mostly for self-hosters, who otherwise have to read env
 * files to know why mails or payments do nothing.
 */
export function InstanceInfoSection() {
  const t = useTranslations("adminSettings.instance");
  const { data } = trpc.admin.getInstanceInfo.useQuery(undefined, {
    staleTime: 60_000,
  });

  const rows: { key: string; on: boolean | undefined }[] = [
    { key: "mail", on: data?.mail },
    { key: "billing", on: data?.billing },
    { key: "marketing", on: data?.marketing },
    { key: "analytics", on: data?.analytics },
  ];

  return (
    <section className="rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-100 px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-gray-900">
              {t("title")}
            </h2>
            <p className="text-xs text-gray-500">{t("description")}</p>
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-6 py-5 text-sm sm:grid-cols-2">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-gray-600">{t("version")}</dt>
          <dd className="font-mono text-xs text-gray-900">
            {data ? (data.version ?? t("unknownVersion")) : "…"}
          </dd>
        </div>
        {data?.demo && (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-gray-600">{t("demo")}</dt>
            <dd className="text-amber-700">{t("on")}</dd>
          </div>
        )}
        {rows.map((row) => (
          <div key={row.key} className="flex items-start justify-between gap-3">
            <dt className="text-gray-600">
              {t(`${row.key}.label`)}
              <span className="block text-xs text-gray-400">
                {t(`${row.key}.hint`)}
              </span>
            </dt>
            <dd className="flex shrink-0 items-center gap-1.5">
              {row.on === undefined ? (
                "…"
              ) : row.on ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                  <span className="text-gray-900">{t("on")}</span>
                </>
              ) : (
                <>
                  <MinusCircle className="h-4 w-4 text-gray-400" />
                  <span className="text-gray-500">{t("off")}</span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <InstanceOperations />
    </section>
  );
}
