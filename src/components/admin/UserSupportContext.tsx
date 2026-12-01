"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { trpc } from "@/providers/trpc-provider";

function ContextSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function UserSupportContext({ userId }: { userId: string }) {
  const t = useTranslations("adminUsers.supportContext");
  const common = useTranslations("common");
  const format = useFormatter();
  const { data, isLoading, isError } =
    trpc.admin.getUserSupportContext.useQuery({ userId });

  if (isLoading) return <p role="status">{common("loading")}</p>;
  if (isError || !data) return <p role="alert">{t("loadError")}</p>;

  const date = (value: Date) =>
    format.dateTime(value, { dateStyle: "medium", timeStyle: "short" });
  const empty = <p className="text-sm text-gray-600">{t("empty")}</p>;

  return (
    <div className="grid gap-4 break-words text-sm md:grid-cols-2">
      <ContextSection title={t("subscription")}>
        {data.subscription ? (
          <p>
            {t("subscriptionSummary", {
              source: t(`source.${data.subscription.source ?? "none"}`),
              status: data.subscription.status,
            })}
          </p>
        ) : (
          empty
        )}
      </ContextSection>
      <ContextSection title={t("organizations")}>
        {data.organizations.length ? (
          <ul className="space-y-2">
            {data.organizations.map((org) => (
              <li key={org.id}>
                {t("organizationSummary", { name: org.name, role: org.role })}
              </li>
            ))}
          </ul>
        ) : (
          empty
        )}
      </ContextSection>
      <ContextSection title={t("devices")}>
        {data.devices.length ? (
          <ul className="space-y-2">
            {data.devices.map((device) => (
              <li key={device.id}>
                <div className="font-medium">
                  {device.deviceName || device.os || t("unnamedDevice")}
                </div>
                <div className="text-gray-600">
                  {device.lastSyncAt
                    ? t("lastSync", { date: date(device.lastSyncAt) })
                    : t("neverSynced")}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          empty
        )}
      </ContextSection>
      <ContextSection title={t("tickets")}>
        {data.tickets.length ? (
          <ul className="space-y-2">
            {data.tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  href={`/admin/support/${ticket.id}`}
                  className="font-medium text-brand-700 underline"
                >
                  {ticket.subject}
                </Link>
                <div className="text-gray-600">
                  {t("recordSummary", {
                    status: ticket.status,
                    date: date(ticket.updatedAt),
                  })}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          empty
        )}
      </ContextSection>
      <ContextSection title={t("openFindings")}>
        <p>
          {t("openFindingsCount", { count: data.findingSummary.openCount })}
        </p>
        {data.findingSummary.highestSeverity && (
          <p className="text-gray-600">
            {t("highestSeverity", {
              severity: t(`severity.${data.findingSummary.highestSeverity}`),
            })}
          </p>
        )}
      </ContextSection>
      {data.findings !== null && (
        <ContextSection title={t("findings")}>
          {data.findings.length ? (
            <ul className="space-y-2">
              {data.findings.map((finding) => (
                <li key={finding.id}>
                  <div className="font-medium">
                    {t("findingSummary", {
                      detector: finding.detector,
                      severity: finding.severity,
                      count: finding.count,
                    })}
                  </div>
                  <div className="text-gray-600">
                    {t("recordSummary", {
                      status: finding.status,
                      date: date(finding.lastSeen),
                    })}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            empty
          )}
        </ContextSection>
      )}
    </div>
  );
}
