"use client";

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Clock,
  CreditCard,
  MessageSquare,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useAdminContext } from "@/components/admin/AdminContext";
import { ChurnRiskWidget } from "@/components/admin/ChurnRiskWidget";
import { GrowthWidget } from "@/components/admin/GrowthWidget";
import { useIncludeTestAccounts } from "@/components/admin/TestAccountFilter";
import { useBrand } from "@/components/BrandContext";
import { trpc } from "@/providers/trpc-provider";

const BRAND_LABELS: Record<string, string> = {
  timetrack: "TimeTrack",
  timewren: "TimeWren",
};

function brandLabel(brand: string): string {
  return BRAND_LABELS[brand] ?? brand;
}

function MetricCard({
  label,
  value,
  icon: Icon,
  href,
  color = "blue",
}: {
  label: string;
  value: string | number;
  icon: React.ElementType;
  href?: string;
  color?: "blue" | "green" | "amber" | "purple";
}) {
  const colorMap = {
    blue: "bg-blue-50 text-blue-600",
    green: "bg-green-50 text-green-600",
    amber: "bg-amber-50 text-amber-600",
    purple: "bg-purple-50 text-purple-600",
  };

  const content = (
    <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-gray-500">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
        </div>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-lg ${colorMap[color]}`}
        >
          <Icon className="h-4.5 w-4.5" />
        </div>
      </div>
    </div>
  );

  if (href) {
    return <Link href={href}>{content}</Link>;
  }
  return content;
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
      <div className="h-4 w-20 rounded bg-gray-200" />
      <div className="mt-2 h-7 w-16 rounded bg-gray-200" />
    </div>
  );
}

interface PersonRow {
  userId: string;
  name: string | null;
  brand: string;
  at: Date | string | null;
}

function PeopleList({
  title,
  icon: Icon,
  rows,
  empty,
  showBrand,
}: {
  title: string;
  icon: React.ElementType;
  rows: PersonRow[] | undefined;
  empty: string;
  showBrand: boolean;
}) {
  const t = useTranslations("adminShell.dashboard");
  const format = useFormatter();
  return (
    <div className="rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
        <Icon className="h-4 w-4 text-gray-500" />
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {rows && rows.length > 0 && (
          <span className="ml-auto rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
            {rows.length}
          </span>
        )}
      </div>
      {!rows ? (
        <div className="h-24 animate-pulse bg-gray-50" />
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-gray-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-50">
          {rows.map((row) => (
            <li key={row.userId}>
              <Link
                href={`/admin/users/${row.userId}`}
                className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm hover:bg-gray-50"
              >
                <span className="min-w-0 flex-1 truncate text-gray-900">
                  {row.name || t("unnamed")}
                </span>
                {showBrand && (
                  <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">
                    {brandLabel(row.brand)}
                  </span>
                )}
                {row.at && (
                  <span className="shrink-0 text-xs text-gray-500">
                    {format.relativeTime(new Date(row.at))}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AdminDashboardPage() {
  const includeTestAccounts = useIncludeTestAccounts();
  const t = useTranslations("adminShell");
  const tActivity = useTranslations("adminActivity");
  const format = useFormatter();
  // Hostens brand (TimeWren på timewren.com), ikke build-brandet.
  const brand = useBrand();
  const { capabilities } = useAdminContext();
  // Until capabilities load, assume billing (Cloud) to avoid layout jumps.
  const billing = capabilities?.billing ?? true;

  const { data: stats, isLoading: statsLoading } =
    trpc.admin.getSystemStats.useQuery({ includeTestAccounts });
  const { data: finance, isLoading: financeLoading } =
    trpc.admin.getFinanceOverview.useQuery(
      { includeTestAccounts },
      { enabled: billing },
    );
  const { data: today } = trpc.admin.getTodayActions.useQuery({
    includeTestAccounts,
  });
  const { data: recentUsers, isLoading: usersLoading } =
    trpc.admin.listUsers.useQuery({
      includeTestAccounts,
      limit: 5,
      offset: 0,
      sortBy: "created",
      sortDir: "desc",
    });
  // Changes only: views (view_*, list_*) would fill the list with the
  // dashboard's own page loads.
  const { data: activityLog, isLoading: activityLoading } =
    trpc.admin.getActivityLog.useQuery({
      limit: 5,
      offset: 0,
      excludeViews: true,
    });

  const isLoading = statsLoading || (billing && financeLoading);
  const brands = today?.brands ?? [];
  const multiBrand = brands.length > 1;
  const actionLabel = (action: string) =>
    tActivity.has(`actions.${action}`)
      ? tActivity(`actions.${action}`)
      : action.replace(/_/g, " ");
  const cardCount = billing ? 5 : 3;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">
          {t("nav.dashboard")}
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          {t("dashboard.subtitle", { brand: brand.name })}
        </p>
      </div>

      {/* Metric cards */}
      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${
          billing ? "xl:grid-cols-5" : "xl:grid-cols-3"
        }`}
      >
        {isLoading ? (
          Array.from({ length: cardCount }, (_, i) => `sk-${i}`).map((k) => (
            <SkeletonCard key={k} />
          ))
        ) : (
          <>
            <MetricCard
              label={t("dashboard.totalUsers")}
              value={stats?.totalUsers ?? 0}
              icon={Users}
              href="/admin/users"
              color="blue"
            />
            <MetricCard
              label={t("dashboard.newThisMonth")}
              value={stats?.newUsersThisMonth ?? 0}
              icon={UserPlus}
              color="green"
            />
            <MetricCard
              label={t("activeOrganizations")}
              value={stats?.activeOrganizations ?? 0}
              icon={Building2}
              color="blue"
            />
            {billing && (
              <>
                <MetricCard
                  label="MRR"
                  value={
                    finance
                      ? format.number(Math.round(finance.mrrActual), {
                          style: "currency",
                          currency: "DKK",
                          maximumFractionDigits: 0,
                        })
                      : "–"
                  }
                  icon={Wallet}
                  href="/admin/finance"
                  color="purple"
                />
                <MetricCard
                  label={t("dashboard.activeSubscriptions")}
                  value={finance?.counts.active ?? 0}
                  icon={TrendingUp}
                  color="amber"
                />
              </>
            )}
          </>
        )}
      </div>

      {/* Today: who to write to */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-gray-900">
            {t("dashboard.today")}
          </h2>
          {today && today.openTickets > 0 && (
            <Link
              href="/admin/support"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-brand-600 hover:bg-brand-50"
            >
              <MessageSquare className="h-4 w-4" />
              {t("dashboard.openTickets", { count: today.openTickets })}
            </Link>
          )}
        </div>
        <div
          className={`grid grid-cols-1 gap-4 ${
            billing ? "lg:grid-cols-3" : "lg:grid-cols-1"
          }`}
        >
          {billing && (
            <PeopleList
              title={t("dashboard.trialsEnding")}
              icon={Clock}
              rows={today?.trialsEnding}
              empty={t("dashboard.noneTrialsEnding")}
              showBrand={multiBrand}
            />
          )}
          <PeopleList
            title={t("dashboard.notActivated")}
            icon={AlertTriangle}
            rows={today?.notActivated}
            empty={t("dashboard.noneNotActivated")}
            showBrand={multiBrand}
          />
          {billing && (
            <PeopleList
              title={t("dashboard.pastDue")}
              icon={CreditCard}
              rows={today?.pastDue}
              empty={t("dashboard.nonePastDue")}
              showBrand={multiBrand}
            />
          )}
        </div>
      </section>

      {/* Per brand */}
      {brands.length > 0 && (
        <section className="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <caption className="border-b border-gray-100 px-5 py-3 text-left text-sm font-semibold text-gray-900">
              {t("dashboard.byBrand")}
            </caption>
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr>
                <th scope="col" className="px-5 py-2 text-left font-medium">
                  {t("dashboard.col.brand")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("dashboard.col.signups7")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("dashboard.col.signups30")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("dashboard.col.activated")}
                </th>
                {billing && (
                  <>
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      {t("dashboard.col.active")}
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      {t("dashboard.col.trialing")}
                    </th>
                    <th
                      scope="col"
                      className="px-5 py-2 text-right font-medium"
                    >
                      {t("dashboard.col.pastDue")}
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 tabular-nums">
              {brands.map((row) => (
                <tr key={row.brand}>
                  <th
                    scope="row"
                    className="px-5 py-2 text-left font-medium text-gray-900"
                  >
                    {brandLabel(row.brand)}
                  </th>
                  <td className="px-3 py-2 text-right">{row.signups7}</td>
                  <td className="px-3 py-2 text-right">{row.signups30}</td>
                  <td className="px-3 py-2 text-right">
                    {row.activationCohort > 0
                      ? format.number(
                          row.activatedInCohort / row.activationCohort,
                          {
                            style: "percent",
                            maximumFractionDigits: 0,
                          },
                        )
                      : "–"}
                  </td>
                  {billing && (
                    <>
                      <td className="px-3 py-2 text-right">{row.active}</td>
                      <td className="px-3 py-2 text-right">{row.trialing}</td>
                      <td
                        className={`px-5 py-2 text-right ${
                          row.pastDue > 0 ? "text-amber-700" : ""
                        }`}
                      >
                        {row.pastDue}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-500">
            {t("dashboard.activationHint")}
          </p>
        </section>
      )}

      {/* Revenue & growth: only where billing exists */}
      {billing && <GrowthWidget />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recent signups */}
        <div className="rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-gray-900">
              {t("dashboard.recentSignups")}
            </h2>
            <Link
              href="/admin/users"
              className="flex items-center gap-1 text-xs text-brand-600 hover:text-brand-700"
            >
              {t("dashboard.seeAll")}
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="divide-y divide-gray-50">
            {usersLoading ? (
              <div className="h-40 animate-pulse bg-gray-50" />
            ) : recentUsers?.users && recentUsers.users.length > 0 ? (
              recentUsers.users.map((user) => (
                <Link
                  key={user.id}
                  href={`/admin/users/${user.id}`}
                  className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-gray-50"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-medium text-brand-700">
                    {(user.name || "?").charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900">
                      {user.name || t("dashboard.unnamed")}
                    </p>
                    <p className="text-xs text-gray-500">
                      {user.createdAt
                        ? format.relativeTime(new Date(user.createdAt))
                        : "–"}
                    </p>
                  </div>
                </Link>
              ))
            ) : (
              <div className="px-5 py-8 text-center text-sm text-gray-400">
                {t("dashboard.noSignups")}
              </div>
            )}
          </div>
        </div>

        {/* Recent changes */}
        <div className="rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-gray-900">
              {t("dashboard.recentChanges")}
            </h2>
            <Link
              href="/admin/compliance?tab=activity"
              className="flex items-center gap-1 text-xs text-brand-600 hover:text-brand-700"
            >
              {t("dashboard.seeAll")}
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="divide-y divide-gray-50">
            {activityLoading ? (
              <div className="h-40 animate-pulse bg-gray-50" />
            ) : activityLog?.logs && activityLog.logs.length > 0 ? (
              activityLog.logs.map((log) => (
                <div key={log.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100">
                    <Activity className="h-3.5 w-3.5 text-gray-500" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-gray-900">
                      <span className="font-medium">
                        {log.admin?.name || t("dashboard.system")}
                      </span>{" "}
                      {actionLabel(log.action)}
                      {log.targetUser?.name && (
                        <span className="text-gray-500">
                          {" "}
                          · {log.targetUser.name}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500">
                      {log.createdAt
                        ? format.relativeTime(new Date(log.createdAt))
                        : "–"}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <div className="px-5 py-8 text-center text-sm text-gray-400">
                {t("dashboard.noActivity")}
              </div>
            )}
          </div>
        </div>
      </div>

      <ChurnRiskWidget />
    </div>
  );
}
