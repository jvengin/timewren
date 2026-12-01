# Admin panel review (November 2026)

A walk through `/admin` as five personas, followed by a prioritised plan. The
items marked **Done** landed in the admin overhaul or its follow-up PRs. The
remaining items are GitHub issues with the label `admin-panel`.

## Map of the panel

| Page | Shows | Main procedures | Who |
| --- | --- | --- | --- |
| `/admin` | KPIs, "Today" lists, per-brand table, revenue widget, recent signups and changes, churn risk | `getSystemStats`, `getFinanceOverview`, `getTodayActions`, `listUsers`, `getActivityLog`, `getChurnRisk` | supporter |
| `/admin/users`, `/admin/users/[id]` | user list with segments and bulk actions; user detail with role-aware tabs | `listUsers`, `getUserForSupport`, `getUserSupportContext`, `getUserTimeline`, `getUserBilling` … | supporter (some tabs admin) |
| `/admin/prospects` | trials and sales demos | `prospects.listTrials`, `prospects.listDemos` | admin, billing |
| `/admin/support` (+ `[ticketId]`, `templates`) | ticket inbox, ticket thread, reply templates | `admin.list`, `getTicket`, `reply`, `supportTemplates.*` | supporter |
| `/admin/finance` | MRR, Alunta revenue, subscriptions, accruals, bookkeeping guide, billing webhooks | `getFinanceOverview`, `getAluntaRevenue`, `getMrrHistory`, `getAccrualSchedule` … | supporter (some tabs admin), billing |
| `/admin/growth` (tabs overview, funnel, scenarios) | journey stages, attribution, onboarding funnel, what-if | `getJourneyStages`, `getAttributionBreakdown`, `getOnboardingFunnel` | supporter |
| `/admin/analytics` (+ `retention`) | usage, engagement, adoption, Plausible traffic, cohorts | `getUserGrowthData`, `getFeatureUsageStats`, `plausible.*`, `getCohortRetention` | supporter |
| `/admin/broadcasts` | in-app/mail broadcasts | `broadcasts.*` | admin |
| `/admin/monitoring` (+ `cron`) | health score, cron log, mail log, error summary, silent crons | `getSystemHealth`, `getCronJobLogs`, `webhooks.listEmailDeliveries`, `getCronJobsOverview` | supporter for system status, admin for job and delivery details |
| `/admin/stabilitet` | stability detector findings, client versions, timer trail | `admin.stability.*` | admin |
| `/admin/desktop` | licences, devices, trials, waitlist | `admin.desktop.*` | admin |
| `/admin/webhooks` | billing webhooks, mail deliveries, Resend events, integration syncs | `admin.webhooks.*` | admin |
| `/admin/email-forwarding` | inbound forwarding rules and logs | `emailForwarding.*` | supporter (writes admin) |
| `/admin/compliance` (tabs security, gdpr, activity) | security overview and trail, GDPR requests, audit log | `admin.security.*`, `admin.gdpr.*`, `getActivityLog` | security/GDPR admin, activity supporter |
| `/admin/feedback`, `/admin/help-feedback`, `/admin/roadmap` | user feedback, help-article votes, public roadmap | `feedback.*`, `helpFeedback.summary`, `roadmap.*` | admin |
| `/admin/settings` | instance info, notifications (mail/Discord), support inboxes, feature flags, changelog | `getInstanceInfo`, `getNotificationSettings`, `getInboxes`, `getFeatureFlags` … | admin |
| `/admin/beta-signups` | the old beta waitlist (moved from `/dashboard/admin`) | `betaSignup.admin*` | admin, marketing |

`/dashboard/admin/*` only redirects to `/admin/*`. `/admin/security`, `/gdpr`,
`/activity`, `/scenarios` and `/onboarding-funnel` redirect to their tab.

## Findings per persona

### 1. Mads as solo founder, Monday morning

"Is it going well, and who do I write to today?"

- **Was missing:** one place with people to act on. Trials ending, sign-ups
  who never logged time and failed payments were spread over prospects,
  growth and finance, or not shown at all (`pastDueSince` was never read).
  **Done:** dashboard "Today" with three bounded lists and the open-ticket
  count (`src/lib/trpc/routers/admin/today.ts`).
- **Was missing:** brands. `users.brand` exists, but no metric split by it.
  **Done:** per-brand table (new sign-ups 7/30 days, activation, paying,
  trial, past due). **Done (#1380):** a brand filter (TimeTrack, TimeWren,
  both) on analytics, retention, growth and finance, kept in `?brand=` and
  shown only when the instance serves several brands. Users count by
  `users.brand`, subscriptions by their workspace brand (else the owner's);
  Alunta revenue is TimeTrack only. Helpers: `src/lib/admin/brand-filter.ts`
  (URL and input) and `brand-filter-sql.ts`.
- **Wrong number:** the MRR badge "vs. last month" compared the users' own
  paid client invoices (GMV, `getRevenueTrends`) instead of subscription MRR.
  **Done:** it now uses `getMrrHistory`. "Trial → Paid" was really
  active/(active+canceled); **Done:** relabelled "Retained" with a tooltip.
- **Noise:** "Recent activity" was filled with the dashboard's own page loads
  ("viewed system stats", "viewed activity log"). **Done:** changes only.
- **Fixed (#1381):** MRR valued TimeWren's EUR Stripe subscriptions with the
  DKK price book. Decided 28/11-2026: MRR is shown per currency, and totals are
  DKK with EUR converted at the fixed ERM II central rate 7.46038
  (`DKK_PER_EUR` in `src/lib/admin/mrr-currency.ts`). A subscription is EUR
  when it has a Stripe id on a TimeWren workspace (TimeTrack rows can carry a
  historical Stripe id); store purchases use the store product currency
  (`STORE_PRICE_CURRENCY`, DKK); everything else is DKK.
- **Decided (#1382):** "activated" had three definitions (onboarding
  completed, has a time entry, has an invoice) and sign-ups were counted four
  ways. See [Metric definitions](#metric-definitions).

### 2. Support (supporter role)

- **Broken for supporters:** the sidebar showed every page, most of which
  answer 403 for a supporter; the user detail page opened on the admin-only
  profile tab and showed nothing; the user list showed bulk actions that are
  all admin-only. **Done:** role-aware sidebar and palette
  (`src/lib/admin/nav.ts`), supporters start on the timeline, no bulk
  selection for supporters, compliance shows supporters only the audit tab.
- **Data leak:** `admin.exportUserData` (supporter) returned the full user row,
  including Billy, Dinero, e-conomic, TimeOps and AI keys. **Done:** credentials
  are stripped and replaced by `credentialsConfigured` flags.
- **Privilege escalation:** a supporter could turn a personal reply template
  into a system template via `updateTemplate`. **Done.**
- **Broken ban:** "Ban domain" on a user wrote `banned_email_domains`, which
  the normal signup hook does not read. **Done:** both tables are written.
  `bulkBanDomain` matched with `LIKE '%@<input>'` without escaping; **Done:**
  exact domain match, validated input, staff accounts never banned. Admins can
  review and lift bans in Compliance → Security. The list merges both signup
  paths, and lifting a ban removes it from both and writes one audit entry.
- **Audit gaps:** ticket notes, priority, inbox and signature changes were not
  logged; viewers filtered on action names that are never written
  (`change_user_role`, `manual_verify_email`, …). **Done:** one list of actions
  (`src/lib/admin/audit-actions.ts`) with a test that scans the routers, labels
  for every action, CSV export of the audit log for admins.
- **Done:** the Support context tab shows the subscription governing the user's
  primary workspace, organization memberships, desktop sync times and up to 20
  recent tickets. Supporters see a summary of the user's stability findings: the
  number of open findings and the highest severity. Detector, details,
  observation times and the findings themselves stay admin-only (decided
  29/11-2026 so supporters get no more access than before); platform admins
  also see up to 20 recent findings.
- **Done:** the user list searches by name and exact email or user ID, ignoring case.
- **Done:** ticket replies and bulk mail resolve template variables on send.
  Bulk mail supports `{name}`, `{email}`, `{company}` and `{agent_name}`.
  Replies also support `{ticket_subject}`. A variable is `{name}` where the name matches `[A-Za-z_][\w.]*`; unknown ones (such as
  `{first.name}`) stop delivery. Other braced text, such as JSON or `{ start(); }`,
  is sent as written. Bulk mail validates subject and body before looking up
  recipients and rejects the batch if any personalized subject is blank.
  Transport failures count as failed sends in the result and audit log.
- **Done (#1375):** impersonation is logged by the server, including stop and
  expiry, and actions during impersonation record the admin as
  `impersonatedBy`.
- **Done (#1374):** supporters no longer read data they are otherwise denied:
  the mail log, timeline details, audit log and ⌘K results mask email
  addresses and leave out IP addresses (`src/lib/admin/supporter-view.ts`).

### 3. Ops / on-call

- **False green:** monitoring, the health score, the error summary, the
  webhooks mail tab and the weekly digest read `email_delivery_logs`, which
  nothing writes. Mail health was always 100%. **Done:** all of them read
  `sent_emails` (written by the mail logger, updated by the Resend webhook).
  The trial-reminder cron deduplicated on the same dead table. **Done.**
- **Write amplification:** polled views logged an audit row on every refetch
  (monitoring ~5 rows a minute per open tab). **Done:** read-only views are
  logged once per admin, action and target per 10 minutes.
- **Missing (Issue):** one "status now" view: silent or failing crons, bounces
  and complaints in the last 24 h, failed billing webhooks, open stability
  findings, Electric/desktop sync. The current score averages cron and mail
  success over 24 h, so one failing daily job still scores 99%.
- **Done:** both monitoring pages share the 24-hour cron overview and the
  same run log. The mail tabs share delivery counts for the selected time
  window. These three procedures require admin access. Supporters retain
  the system health, session counts and error summary.
- **Performance (Issue):** all-time `GROUP BY` over `cron_job_logs` every 30 s
  (no `(job_name, started_at)` index, no retention), no `sent_at` index on
  `sent_emails`, no `target_user_id` index on `admin_activity_logs`.
- **Issue:** `docs/cron-jobs.md` lists 13 of 48 jobs.

### 4. Growth / finance

- **Issue:** no funnel from visit to paying; `getOnboardingFunnel` is six
  independent counts, not a funnel. Attribution is source/campaign counts with
  no activation or paying split.
- **Issue:** `getUserRetentionCohorts` runs up to 21 sequential queries and
  skips the demo filter; `getCohortRetention` scans all time entries.
- **Fixed (#1373):** several metric procedures ignored `isDemo` while the rest
  applied it (`getFeatureUsageStats`, `getFeatureAdoptionRates`,
  `getActiveUserCounts`, `getUserEngagementStats`, and the retention cohorts).
  All analytics procedures now use `excludeDemoAndTestUsers` from
  `src/lib/test-accounts.ts`.
- **Issue:** `fetchNonDemoSubscriptions` loads every subscription column
  (including store purchase tokens) into memory, six times per finance visit.

### 5. Self-hoster of TimeWren

- **Cloud-only pages:** finance, trials & demo and the roadmap make no sense
  without billing or the marketing site. **Done:** they are hidden when the
  instance has no payment provider or marketing build
  (`admin.getCapabilities`), and the dashboard drops MRR, revenue and trial
  lists there.
- **Missing:** what is configured. **Done:** Settings → Instance shows the
  deployed version and whether mail, billing, marketing pages and analytics
  are configured.
- **Issue:** no test mail from Settings, no update check against the latest
  release, no backup status, ops alerts only via Discord.

## Metric definitions

Decided by Mads on 28/11-2026 (#1382). The code is in
`src/lib/admin/metric-definitions.ts`; every admin page uses it.

- **Sign-up:** a new user row, counted by `users.createdAt` in
  Europe/Copenhagen. "Last N days" starts at Copenhagen midnight N-1 days
  before today, so "7 days" is today and the six days before it. Demo rows are
  never counted; test accounts are left out unless the test-account filter is
  on (`excludeDemoAndTestUsers`; a NULL `is_demo` is a real user). Staff
  accounts (roles admin and supporter) are not customers and are never
  counted (decided 29/11-2026), whatever the test-account filter says
  (`signupPopulation`, `excludeStaffSql`).
- **Activated:** the user logged a time entry (`time_entries.created_at`)
  within 7 days of signing up. Unless test accounts are included, entries in
  test workspaces do not count, on the dashboard and in the funnel alike.
- **Activation rate:** measured on a closed cohort: the sign-ups from 37 to 7
  days ago, all of whom have had their full 7 days. The rate is activated
  members divided by cohort size, so it does not depend on who happened to
  log time early. The funnel's "Activated" step uses the same definition
  over every sign-up ever (all-time), so it is not the dashboard rate; the
  help texts on both pages say so.
- **Onboarding completed** and **invoice created** are their own, separately
  named funnel steps (`getOnboardingFunnel` keys `onboarding_completed`,
  `invoice_created`) and are never called activation.

Where they are used: the dashboard per-brand table (`getTodayActions`), the
onboarding funnel, attribution sign-ups, user growth, retention cohorts and
`getSystemStats.newUsersThisMonth`. The staff rule covers only these sign-up,
activation and cohort counts. Usage, revenue and engagement metrics (system
stats totals, platform GMV, revenue trends, feature usage and adoption,
DAU/WAU/MAU, lifecycle stages, engagement) leave demo and test accounts out
but keep staff in, because an admin's or supporter's own work on the instance
is real usage.

## Prioritised plan

Effort: S < half a day, M 1-2 days, L more.

### Remove

| Item | Where | Effect | Effort | Status |
| --- | --- | --- | --- | --- |
| Legacy `/dashboard/admin` layout and its i18n keys | `src/app/(app)/dashboard/admin/layout.tsx`, `adminShell.legacy` | 216 lines of dead chrome | S | Done |
| Duplicate standalone pages for tabs | `/admin/security`, `gdpr`, `activity`, `scenarios`, `onboarding-funnel` | one place per view; redirects keep links | S | Done |
| Unused procedures | `getWebhookDelivery`, `getFoundingTierStatus`, `bulkDeleteUsers`, `getCalendarHealth` | less surface (an unused bulk delete) | S | Done |
| Unused components | `SystemStatusCard`, `BetaSignupForm` | dead code | S | Done |
| Dead table `email_delivery_logs` | schema, export registry, account deletion | drop after a release with no readers | S | Issue |
| Duplicate cron/mail procedures | `monitoring.ts`, `webhooks.ts` | one source per number | M | Done |
| Second `logAdminAction` in `emailForwarding.ts` | `src/lib/trpc/routers/emailForwarding.ts` | one audit path (throttling, actions list) | S | Done |

### Optimize

| Item | Where | Effect | Effort | Status |
| --- | --- | --- | --- | --- |
| Throttle audit rows for polled views | `src/lib/trpc/routers/admin/shared.ts` | ~7,000 fewer rows a day per open monitoring tab | S | Done |
| Cron overview: bounded window + composite index + retention | `monitoring.ts`, schema | 30 s poll no longer scans all history | M | Done (#1367) |
| Indexes: `sent_emails.sent_at`, `admin_activity_logs.target_user_id` | schema (additive migration) | mail health and user timeline stay fast | S | Done (#1368) |
| `listUsers` count subqueries over whole tables | `users.ts` | user list and dashboard load faster | M | Done (#1369) |
| Per-row health score on the user list (20 × 9 queries) | `users/page.tsx`, `getUserHealthScore` | one batched query | M | Done (#1370) |
| Finance: select only needed subscription columns, compute once | `finance.ts` | less memory, no store tokens in JS | M | Done (#1371) |
| Retention cohorts: one query instead of up to 21 | `analytics.ts` | analytics engagement tab | S | Done (#1372) |

### Improve

| Item | Where | Effect | Effort | Status |
| --- | --- | --- | --- | --- |
| Role-aware sidebar and palette, one nav list | `src/lib/admin/nav.ts` | supporters see only what works | S | Done |
| Tabs in `?tab=` (palette links worked only on page load) | `src/hooks/useAdminTab.ts` | deep links, reload keeps tab | S | Done |
| Strip credentials from the data export | `src/lib/admin/user-export.ts` | closes a key leak to supporters | S | Done |
| Template scope check, ban fixes | `supportTemplates.ts`, `moderation.ts`, `users.ts` | closes escalation and broken ban | S | Done |
| One audit action list, missing support logs, label for every action, views hidden by default | `src/lib/admin/audit-actions.ts` | a usable audit trail | S | Done |
| Mail health from `sent_emails` | `src/lib/admin/email-health.ts` | real bounce/complaint numbers | S | Done |
| MRR delta and retention label | `GrowthWidget.tsx` | correct founder numbers | S | Done |
| Supporters: no admin-only data via side doors | `src/lib/admin/supporter-view.ts`; `monitoring.ts`, `search.ts`, `users.ts` timeline, `analytics.ts` audit log | consistent permissions | M | Done (#1374) |
| Impersonation logged on the server, incl. stop | `auth.ts`, `src/lib/admin/impersonation-audit.ts` | trustworthy audit | M | Done (#1375) |
| Template variables in ticket replies and bulk mail | `support/[ticketId]/page.tsx`, `BulkEmailModal.tsx` | no empty or literal `{name}` | S | Done |
| Move remaining hard-coded Danish to the catalogs | finance, prospects, analytics, support, desktop, webhooks, stability, email forwarding, feedback, roadmap, broadcasts | self-hosters in other languages | L | Issue |
| Discord webhook URL: validate host, do not echo the stored secret | `notifications.ts`, `discord-webhook-url.ts` | no request to arbitrary hosts | S | Done (#1378) |

### Extend

| Item | Where | Effect | Effort | Status |
| --- | --- | --- | --- | --- |
| Dashboard "Today" lists and per-brand table | `today.ts`, `admin/page.tsx` | founder knows who to write to | M | Done |
| Instance capabilities and Settings → Instance | `capabilities.ts`, `InstanceInfoSection.tsx` | panel works for self-hosters | S | Done |
| Audit log CSV export button | `ActivityView.tsx` | compliance export | S | Done |
| "Status now" ops card (red/amber/green) | monitoring | on-call sees what burns | M | Issue |
| Brand filter on metric pages | `analytics.ts`, `finance.ts`, `TestAccountFilter` | TimeTrack vs TimeWren everywhere | M | Done (#1380) |
| Support context on the user page (subscription source, org, devices, tickets, finding summary; full findings admin-only) | `users/[userId]` | fewer round trips per ticket | M | Done |
| Search users by email/id in the list | `users.ts`, `users/page.tsx` | support finds people fast | S | Done |
| Banned domains list with unban | `moderation.ts` (`listBannedDomains`, `unbanEmailDomain`) | reversible bans | S | Done |
| Self-host: test mail, update check, backup status | settings | operable without shell access | M | Issue |
| Funnel visit → signup → activated → paying, by source | growth | growth decisions | L | Issue |

## Monitoring → Status now

This card is administrator-only. The highest severity wins. Inactive signals are
excluded and a failed status request shows an unavailable state.

| Signal | Amber | Red |
| --- | --- | --- |
| Scheduled crons | Latest run was partial | Latest run failed, or a scheduled job has no run inside the cron log retention window (`CRON_LOG_RETENTION_DAYS`) or exceeded twice its expected interval. The weekday-only AI suggestions job has a 96-hour allowance. |
| Mail delivery | At least 3 bounced messages in the last 24 hours that are also more than 5 % of the mail sent in that window (a single bounce is noise on a busy instance) | At least one complaint in the last 24 hours |
| Billing webhooks (Stripe and Alunta) | At least one event processed in the last 24 hours still needs review | At least one event processed in the last 24 hours is still in error |
| Stability findings | At least one open finding | At least one open critical finding |
| Electric | — | Only one of the required settings is configured, or the upstream `/v1/health` probe fails or takes more than 3 seconds |
| Desktop sync | Information only, never changes the overall status: how many devices that contacted the sync API in the past seven days have not contacted it in 24 hours | — |

Mail counts distinct messages per Resend event type using the event timestamp.
Electric is inactive when both settings are unset. Desktop is inactive when no
device has contacted the sync API in seven days. The contact timestamp measures
activity and does not verify the contents of a desktop sync. A device nobody opened
yesterday is normal (weekends, part-time users), which is why the desktop
signal is shown but not graded.
