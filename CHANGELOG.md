# Changelog

All notable changes to the TimeWren web app, API and Docker image are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/) as described in [docs/oss/versioning.md](docs/oss/versioning.md).
The browser extension, desktop app and mobile app have their own changelogs and version numbers.

Groups: `Breaking` (needs a `Migration` group in the same release), `Added`, `Changed`, `Deprecated`,
`Removed`, `Fixed`, `Security`.

## [Unreleased]

### Added

- Sign-in with your own OpenID Connect identity provider (Authelia, Keycloak, Authentik, Zitadel, …). Set `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`, and optionally `OIDC_PROVIDER_NAME` and `OIDC_SCOPES`; the callback is `/api/auth/callback/oidc`. The ID token is always verified and PKCE is always used. Accounts are linked by email only when the provider reports it verified, and users can link the provider under Settings, Security.
- Payment terms and invoice text per project. A project can set its own days until due and a fixed text for the invoice notes, such as a purchase order or work order number. They apply when every time entry on an invoice belongs to that project, both when an invoice is generated from tracked time (web, desktop, REST and MCP) and when one is created with time entries; an invoice that mixes projects uses the client's terms as before. The due date now resolves as: an explicit due date, the project's terms, the client's, the template's, then 14 days. Typed notes still win over the project's text. The fields are on the project form and in the public API (`paymentTermsDays`, `invoiceNote` on `POST` and `PATCH /api/v1/projects`). One additive migration (`0172_project_payment_terms`).

### Fixed

- Social sign-in, magic link and passkey on the login page ignored `?redirect=` and always went to the start page, so connecting an MCP client through OAuth ended on the dashboard instead of returning to the authorization step when you signed in with anything but email and password.
- Exporting an invoice to Billy or Dinero always proposed 14 days of payment terms, so the client's or project's terms were lost unless retyped. The export dialog now starts with the invoice's own terms (its due date minus its issue date).

## [0.39.1] - 2026-12-05

### Fixed

- In-app purchases from a second Android app were rejected: the server read one Play package name, so the new TimeTrack Android app (`dk.mahoje.timetrack`, same subscription ids as the original `dk.timetrack.app`) could not buy anything. A purchase is now looked up against every package in the new `GOOGLE_PLAY_PACKAGE_NAMES` list (comma separated) and acknowledged on the package it was found in, and the Play notification webhook accepts every package on the list and ignores any other. `storeBilling.verifyGoogle` takes an optional `packageName` and rejects one that is not on the list. `GOOGLE_PLAY_PACKAGE_NAME` still works, and with neither variable set only `dk.timetrack.app` is accepted, as before.

## [0.39.0] - 2026-12-01

### Added

- Activity types for every account, not only with the enterprise module: define recurring task types such as bookkeeping, payroll or VAT once under **Settings → Activity types** and pick one when tracking time for any client, on the timer (the top bar next to the project on wide screens, otherwise under "More", and the timer widget), the save dialog after stopping, the quick entry, the new entry page and the edit dialog. A neutral starter set is one click away, the last activity used on a project is preselected, and the time list shows, filters and groups by activity. A project can limit which activity types are allowed, and the server rejects one the project does not allow. Owners and admins manage the list; members pick from it. The public API accepts `activityTypeId` on `POST` and `PATCH /api/v1/time-entries`, and the MCP server has `list_activity_types` and `activityTypeId` on `create_time_entry` and `update_time_entry` (#1418).
- The TimeTrack integrations page (`/integrations`) has a section for partner integrations that other companies build and maintain on the public API. The first is Logi AI by LogicNodes ApS.

### Fixed

- The payment history under Settings → Subscription shows the invoice number and a PDF download again, and names credit notes and credited invoices. Alunta now sends the number as `number` and no PDF link, so the app reads the new field and fetches the PDF through a new `subscription.getInvoicePdf` procedure, which only returns the account's own invoices.

### Security

- `minimatch` is updated to 11.0.10 for CVE-2026-140008 (quadratic-time pattern matching).
- Behaviour change for API users: the REST API (`/api/v1`) and the MCP endpoint with an API key now follow the account's subscription and modules. Every call needs the Public API module (`public_api`) to be enabled for the key's organization, otherwise it returns `403` with `MODULE_DISABLED` (MCP: `403` for the whole request). Writes (`POST`, `PUT`, `PATCH`, `DELETE`, including mark-paid, invoice lines, webhooks and `from-time-entries` with `dryRun`) need an active subscription by the same rule as the app, otherwise they return `402` with `SUBSCRIPTION_REQUIRED` (MCP: write tools return `Subscription required`). Reads keep working after a trial or subscription has expired. Before, switching the module off only hid the API-keys page, and an expired account could still write through an API key wherever the underlying operation did not check the subscription itself, for example the timer (`POST`/`DELETE /timer`) and batch import (`POST /time-entries/batch`); those now return `402` too. Other writes used to fail with a `403 FORBIDDEN` and now return `402 SUBSCRIPTION_REQUIRED`. The OpenAPI document lists the new `402` and `403` responses.

## [0.38.0] - 2026-11-29

### Breaking

- AI features in an organisation are off after upgrading until an owner or admin ticks "AI may process the organisation's data" under Settings → AI, also where members already had their own AI key: until then, users with their own key lose AI in inbound mail, IMAP sync and calendar suggestions. See Security below.
- The Docker image and CI run on Node.js 26 LTS (supported until April 2029). Building from source needs Node.js 26 or newer.
- The image no longer contains `npm`, `npx`, `yarn` or `corepack`. Use `node` for one-off commands in the container.

### Added

- Admin analytics, retention, growth and finance have a brand filter (TimeTrack, TimeWren or both), kept in the URL as `?brand=`. It appears on instances that serve several brands (`MULTIBRAND_ENABLED=1`), and every admin metric procedure accepts the `brand` input. The traffic tab reads the chosen brand's Plausible site (`plausibleSiteId` in `BRANDS_CONFIG`, which needs only `PLAUSIBLE_API_KEY` besides, not `PLAUSIBLE_SITE_ID`) and says so when a brand has none, instead of showing the instance site under the wrong brand. The dashboard's "Today" section counts and lists subscriptions by the brand they bill under (the workspace brand, else the owner's), the same rule as finance.
- Support staff can see the primary workspace’s subscription provider, organization memberships, desktop sync times and recent tickets from the admin user page. They also see how many stability findings are open and the highest severity; platform admins see the findings themselves.
- Administrators can review domain bans and lift them from Compliance → Security.
- Timesheet autopilot: **Time → Today's suggestions** proposes the day's entries from your synced calendars, each with its source, a confidence score and a one-line reason. Accept, edit or dismiss each one; accepted suggestions are saved like a manual entry, so prepaid packages, rates and locks apply. Only meetings that have ended are suggested. Automatic logging above a confidence threshold is off by default and set per user under Settings → AI; it runs on the server when the review opens and every evening at 21:00 (new cron job `timesheet-autopilot`) for today and yesterday in every organisation the user belongs to. Older days in the review only show suggestions, which are logged when you accept them, and the server refuses automatic logging for them. Automatically logged entries have the source `autopilot`, so reports and the audit can tell them from manual entries. One run per user at a time (when another run holds the lock, the review and the evening run try again a little later); it never logs two overlapping suggestions or a suggestion that overlaps time already logged (an entry with a start time but no end time covers its start plus its hours), and skips a suggestion when the day already has an entry without a start time on the same project or client. As a prototype, the review can also take browser history from a file you pick (Google Takeout `BrowserHistory.json`); the file is read in the browser, not stored, and its suggestions are never logged automatically. The day's suggestions are fetched with a POST request, so a long history does not hit the URL length limit.
- AI for the organisation: owners and admins choose a provider and model for the whole organisation under Settings → AI: OpenAI, Anthropic, Mistral (EU) or a local or OpenAI-compatible server such as Ollama. Members can also pick Mistral or a local Ollama for their own key.
- Self-hosting with local AI only: `docker-compose.ollama.yml` runs Ollama next to the app, and `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_SYSTEM_FOR_ALL`, `AI_SYSTEM_ONLY` and `AI_ALLOW_PRIVATE_URLS` configure the server's AI. `AI_SYSTEM_ONLY=true` ignores keys saved on organisations and users, so nothing reaches a cloud provider. See the new Configuration → AI documentation page.
- Admin Monitoring shows current cron, email, billing, stability and Electric status, with the most severe signal setting the overall status. Mail turns amber from 3 bounces that are also more than 5 % of the mail sent in 24 hours; desktop sync is shown as information only.
- Admin Settings can send a test message to the signed-in administrator, show the latest TimeWren release with an opt-out (self-hosted TimeWren only; a failed lookup is retried after an hour), and display the last successful backup when a timestamp marker is configured. Changing the release check and sending a test mail are recorded in the admin activity log.
- E-invoice download: an issued invoice can be downloaded as Peppol BIS Billing 3.0 or OIOUBL 2.1 XML from the invoice page. The XML has the same lines, VAT and total as the PDF and passes the official validators (UBL 2.1 XSD, CEN EN 16931 and Peppol BIS 3 schematrons, the OIOUBL schematron). Nothing is sent; when details are missing, the app says which. See [docs/integrations/einvoice.md](docs/integrations/einvoice.md).
- Clients have e-invoice fields: GLN (EAN number), Peppol ID, the client's reference and a VAT setting (standard, reverse charge for EU businesses, or no VAT for supplies outside the EU). Reverse charge and export put 0 % VAT and a note on the PDF too.
- Company settings have an optional Peppol ID, for sellers whose Peppol address is not their CVR number. Migration `0170` adds the nullable columns `clients.gln`, `clients.peppol_id`, `clients.buyer_reference`, `clients.vat_treatment`, `company_profiles.peppol_id` and `invoices.vat_treatment`; existing clients and invoices keep standard VAT.
- Invoices keep their own VAT treatment (`invoices.vat_treatment`): copied from the client at creation (also for imported, recurring and klippekort renewal invoices) and followed while the invoice is a draft, also when two client updates race, so an issued invoice and its credit note never change amount when the client's VAT setting changes. Sending by mail through Billy or Dinero is refused for invoices with reverse charge or export, since those systems would add VAT the user did not confirm.
- MCP Apps (`io.modelcontextprotocol/ui`) on the MCP server: two new tools, `week_timesheet` (`time:read`) and `klippekort_status` (`prepaid:read`), render an interactive week timesheet and klippekort gauges in clients that support MCP Apps, such as Claude and ChatGPT. Editing an entry in the timesheet goes through `update_time_entry` with the same scope checks, and the klippekort view can ask the assistant for an invoice preview. The views follow the instance's brand name and colours and the client's language and theme. Other clients get a text summary. See the MCP server docs.
- `CRON_LOG_RETENTION_DAYS` (default 90, at least 62) sets how long cron run history is kept. The daily `webhook-cleanup` job deletes older rows from `cron_job_logs`.

### Changed

- Admin user search accepts exact email addresses and user IDs, ignoring case.
- The Docker image is about 400 MB instead of 2 GB (an estimated 131 MB instead of 516 MB to download): it no longer carries the full production `node_modules`, only the Next.js standalone output and the migration script as one bundled JavaScript file. `docker compose pull`, upgrades and rollbacks download far less. Compose files, the Helm chart and environment variables are unchanged.
- The web app builds with React Compiler in annotation mode. Hjem, Overblik and the Time page are compiled and render 12 to 26% fewer components per interaction. Build time is unchanged. `REACT_COMPILER=infer|off` (also a Docker build argument) changes the mode. Measurements and the recommendation for `infer` are in `docs/performance/2026-11-28-react-compiler.md`.
- The timer bar's buttons, kanban cards moved with Alt+arrow keys or "Skift status", and the calendar's day and week switch now animate with View Transitions. Nothing moves when the system asks for reduced motion.
- The calendar fetches the neighbouring day or week ahead of time when you point at or focus an arrow, so switching usually skips the loading spinner.
- Pull request builds reuse Turbopack's build cache on the warm build runner, with a cache key per build profile, OS, Node, Next.js version, lockfile, build config and `NEXT_PUBLIC_*` values. A cached build of the same commit compiled in 27 s instead of 7.3 min and gave the same route manifests; `next-build-cache-verify.yml` repeats that check on demand. A failed cache copy only warns and builds cold (#1361).
- The browser extension builds with Vite 8 and TypeScript 7, like the web app, without the `rollup` override; CI also checks the Chrome and Firefox build output (#1361).
- `npm run lint:promises` runs Oxlint's type-aware `no-floating-promises` and `no-misused-promises` rules next to Biome, in CI and in `npm run check`. Existing client findings are baselined, server code has none (#1361).
- The admin panel has one definition of sign-up and activation (`src/lib/admin/metric-definitions.ts`, recorded in `docs/admin-panel-review.md`). A sign-up is a new user row counted by Copenhagen day; a user is activated by a time entry within 7 days of signing up, and with test accounts left out, entries in test workspaces do not count on any page. The dashboard's activation rate is measured on a closed cohort (sign-ups from 37 to 7 days ago, all of whom have had their 7 days), sign-up counts on every page treat a NULL `is_demo` as a real user, the onboarding funnel's time step is now "Activated (time within 7 days)", attribution counts from Copenhagen midnight, and retention cohorts count the same population as the other pages. Staff accounts (admin and supporter) are not customers: they never count as sign-ups, in activation or in retention cohorts, while usage and revenue metrics (GMV, revenue trends, feature usage, engagement) still include their own work. The help texts say that the funnel's "Activated" step is all-time, while the dashboard rate is measured on the closed cohort.
- All AI features now go through one provider-neutral layer built on the Vercel AI SDK instead of calling the `openai` SDK directly. The AI log records the model that was actually used, and missing AI consent or setup is shown in the user's language. `AI_ENGINE=openai-legacy` switches OpenAI-compatible providers back to the old client.
- The TimeWren Docker image sets `APP_VERSION` to the release version plus the short commit (`1.4.0-3f2a9c1`) instead of the full commit SHA, so Admin Settings can compare it with the latest release.
- The instance `/download` page offers the signed TimeWren Android APK, with a note that the app can connect to this server, while Google Play is not live (#1352).
- The admin cron overview reads only the retention window through a new `(job_name, started_at)` index (migration `0166_cron_job_logs_job_started_idx`, additive) instead of grouping all cron history on every 30-second refresh. A job with no run in that window shows "No run in N days" instead of "Never run", since older runs are no longer kept.
- Mail health and the admin user timeline use new indexes on `sent_emails.sent_at` and `admin_activity_logs (target_user_id, created_at)` (migration `0167_admin_health_indexes`, additive).
- The admin user list counts clients, projects and time entries only for the users on the page, instead of grouping those tables in full on every load.
- The admin user list loads the health badges for the whole page in one request instead of one request (about nine queries) per row. Scores are unchanged.
- Admin finance reads only the subscription columns it needs (no store purchase tokens or provider ids) and runs the subscription query once per request instead of once per finance panel.
- Admin analytics: sign-up retention cohorts come from one query instead of up to 21 and no longer count demo accounts. Cohort retention reads only the cohort users' time entries.
- Share cron overview, run logs and email delivery queries between admin pages. Supporters retain aggregate system health.
- Document every cron route with its schedule, owning area and purpose.
- Admin broadcasts and roadmap pages read their text from the `da`/`en` message catalogs instead of hard-coded Danish (other admin pages follow, see #1377).

### Fixed

- Building the image from source type-checks again: the performance test config is kept out of the Docker build context like the e2e config (#1409).
- Admin MRR values TimeWren Cloud's Stripe subscriptions with the EUR price list instead of the DKK price book. Finance shows MRR per currency (`mrrByCurrency` in `getFinanceOverview` and `getMrrHistory`), and totals stay in DKK with EUR converted at the fixed ERM II central rate 7.46038. Store purchases use the store product currency.
- The admin dashboard's "Today" section and per-brand table load again; the 7-day sign-up count passed a raw date to PostgreSQL, which the driver rejected.
- Admin feature usage, feature adoption, active users (DAU/WAU/MAU), engagement and retention cohorts no longer count seeded demo users, so they agree with the other metrics on the same page. All of them use one shared filter (`excludeDemoAndTestUsers`).
- Support replies and bulk mail fill template variables for each recipient and reject unknown variables before sending. Only braced names such as `{name}` or `{first.name}` count as variables; braced JSON and code in free text are sent as written. Bulk mail rejects subjects that become blank after substitution and records transport errors as failures.
- The invoice PDF, send and e-invoice routes check the per-member client access like the invoice page, so a member restricted to some clients cannot fetch another client's invoice by id.
- Invoice VAT and totals are rounded to whole øre with one shared rule on the PDF, in the send review and in the e-invoice. The rule rounds the decimal value, so half an øre always rounds up (906.25 kr. at 0.24 % gives 2.18 kr. VAT, as before).
- A credit note uses the template of the invoice it credits, so an invoice on a 0 % template is no longer credited with the default template's 25 %.
- A Peppol ID is refused when it fails the check digit the Peppol validator requires (Norwegian, Swedish and Belgian organisation numbers, Australian ABN), instead of giving XML the receiving side rejects.
- The e-invoice menu returns keyboard focus to its button after a format is chosen.
- A seller's own VAT number is checked against the national Peppol rules: a Norwegian number gets its MVA suffix, and a Swedish number without the 12 digits, a Greek or Icelandic seller, or an Italian seller without a full address gets a clear message instead of XML the receiving side rejects. A Peppol ID written as 0184:DK12345678 is accepted.
- Support impersonation ("Log in as user") is audited by the server: the start (with the reason, which is now required by the server), the stop and the expiry are written to the admin audit log, and actions logged while an admin is logged in as a user record the admin's id as `impersonatedBy`. Before, only the start was logged, from the browser. The end is logged in the same transaction as the session's deletion, and the start right after the session is created, before its cookie is set (the session is removed again if the write fails), so a failed write blocks the change instead of leaving it unlogged, and the log never records a change that did not happen; this also covers Better Auth endpoints such as accepting an invitation, and a user revoking the support session from their security settings. A revoke while the start is being logged waits for it, so the log never shows an end before its start, and a session that was revoked before its start was logged gives the admin an error instead of a dead session; a support session whose start was never logged leaves no end row either. Stop no longer fails, leaving the admin with a dead support session, when Better Auth's own redundant delete of the already ended session would fail.
- Supporters no longer see data in the admin panel that they are denied elsewhere: ⌘K search shows only the domain of a user's email address (also when the user's name is the address), and the user timeline and the audit log mask email addresses in action details (such as `targetEmail`) and in user names, and leave out IP addresses. The mail log already showed supporters only the recipient's domain. Admins see everything as before.
- Discord webhooks (admin alerts and personal notifications) must be `https://discord.com/api/webhooks/…` or the same on `discordapp.com`; other hosts are rejected when saving, testing and sending. The admin settings page no longer receives the stored webhook URL, only whether one is configured and a masked value, and the URL is only sent when you type a new one.
- The stability page in the admin panel shows a short user id with a link to the user page instead of the user's name or email address.
- The desktop waitlist CSV export in the admin panel escapes commas, quotes and line breaks and neutralizes spreadsheet formulas, like the other CSV exports.
- New installations (and TimeWren instances) created from the schema bootstrap had no indexes on `session.userId` and `session.token`. Migration `0168_session_indexes` adds them where they are missing; existing databases already have them, so it changes nothing there.
- The admin cohort retention page (`/admin/analytics/retention`) failed with a database error on every load. It loads again, and cohort sizes and percentages now count the whole cohort instead of only the users active in the first row's month.
- Local screenshot capture passes the TimeTrack Cloud isolation check on hosts that resolve localhost to IPv6 first, including when Node.js uses an environment-configured HTTP proxy. Each check request times out after two minutes if a route stalls.
- Email forwarding rule changes use the shared admin audit logger.

### Security

- No text is sent to an AI model for an organisation until an owner or admin allows it under Settings → AI ("AI may process the organisation's data"). This also covers members' personal keys and the server's AI. Consent is never turned on by the migration, is checked on every call (revoking it applies at once on every instance), and only the active organisation's calendar, tasks, projects and clients are sent. Mail sync matches customers and asks AI under the organisation the task lands in (the thread's task for replies).
- Custom AI endpoints are checked against the SSRF rules on every request, the connection itself refuses internal addresses (so a changed DNS answer cannot reach an internal service), redirects are refused, a provider without a key no longer falls back to the server's `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, and an invalid HTTP response from a custom endpoint fails that request instead of crashing the server process.
- Changing the organisation's AI provider or base URL drops the saved API key: the change needs a new key in the same save (a local server can clear it), so an admin cannot send the owner's saved key to another server.
- The morning AI suggestions (`ai-suggestions`) only send tasks from the organisation whose consent applies; a user without an organisation only gets their own tasks without an organisation, never tasks from an organisation they have left.
- The SSRF check also refuses NAT64 (`64:ff9b::/96` to an internal IPv4 and `64:ff9b:1::/48`), 6to4 (`2002::/16`) and IPv4-compatible IPv6 addresses to internal IPv4, IPv6 multicast, `198.18.0.0/15` and `224.0.0.0/4` and above. A host name that merely starts with `fc` or `fd` is no longer mistaken for a unique-local IPv6 address. Responses from custom AI endpoints are capped at 10 MB.
- A mail that arrives within ten minutes of a similar mail is merged into the earlier task only when that task belongs to the organisation whose AI consent the mail was processed under, so mail text read by one organisation's model never lands in another organisation's task.

### Migration

- `0171_timesheet_autopilot` adds the `organization_ai_settings` and `time_suggestion_decisions` tables and a nullable `user.timesheet_autopilot_threshold` column. It is additive and runs on start. To keep AI working, an owner or admin of each organisation ticks the consent box under Settings → AI after the upgrade. Self-hosters running their own cron container get the new `timesheet-autopilot` job from `cron/entrypoint.sh` and the Helm chart.
- Self-hosted with the prebuilt image: nothing to do. Building from source: install Node.js 26 or newer first. Scripts that ran `npm`, `npx`, `yarn` or `corepack` inside the container must call `node` directly. Migrations `0166`-`0168` (indexes) and `0170` (e-invoice columns) are additive and run on start.

## [0.37.5] - 2026-11-28

### Changed

- The TimeWren download page offers the Android app as a signed APK until it is on Google Play, and says that every app can connect to TimeWren Cloud or your own server.

### Fixed

- Legacy `TIMEWREN_INDEXABLE` values can no longer mark TimeWren's public marketing pages or HTML documentation as `noindex`. Private app routes and duplicate representations such as Markdown and `llms.txt` remain `noindex`.
- Manual deductions can overdraw prepaid packages that allow it. For block and invoice policies, the dialog accounts for clip rounding when showing and enforcing the maximum deduction.
- Report group labels for entries without a client, project, task, prepaid package, employee or tag follow the report language. Scheduled CSV, XLSX and PDF attachments use the owner’s language.
- Desktop sync returns `PREPAID_DEDUCTION_FAILED` for refused deductions from prepaid packages.
- The "timer has been running for a long time" reminder only appears once the server has confirmed the running timer after a reload or tab focus, so a stale tab from yesterday no longer warns about a timer that just started.
- Stopping a timer in the web app, or cancelling its save dialog, no longer affects a timer started on another device in the meantime. The time is saved to the timer you stopped, with its own project and description, also when you stopped it offline.

## [0.37.4] - 2026-11-25

### Added

- Bulk actions on Time: move selected entries to a project, remove them from their projects (the time stays on the client, and klippekort deductions are reconciled), or link up to 200 entries of one client to an active klippekort with the same balance and overdraft rules as on the card.
- The client page shows hours used in a chosen period (this month, last month, this year, last year or custom), in total and per project, including time without a project. The totals use the same scope and rounding as the reports, and report totals link to the matching time entries.
- Reports can be grouped per klippekort. Time can sit on a project and be deducted from a card at the same time, so the card totals can differ from the project totals. Time without a card is grouped under "Uden klippekort".

### Changed

- The overdraft policy (block, allow or invoice) and the overdraft rate can be changed on an existing klippekort, not only when it is created.

### Fixed

- A klippekort that allows overdraft (allow or invoice) can be chosen at zero balance in every picker in the web app and the browser extension. Automatic choice still prefers a card with balance left.
- A deduction that is an exact number of clips is no longer charged 0.01 h too much because of float rounding (for example six 24-minute clips were drawn as 2.41 h instead of 2.40 h), and an entry stored in hundredths of an hour costs the clips it actually covers (40 minutes, stored as 0.67 h, is two 20-minute clips, not three). The timer, save and quick-entry pickers show the same rounding as the server.
- The dialog for linking time to a klippekort says how much time the card can cover in one entry, using the same per-entry rounding as the server, and why an entry is blocked. Project budgets (total and monthly) are explained in text, not only by colour.
- Every refused klippekort deduction carries the language-neutral error code `PREPAID_DEDUCTION_FAILED`, so the browser extension saves the time without the card in every language instead of rejecting the stop.

## [0.37.3] - 2026-11-23

### Added

- Google Calendar per brand: TimeWren accounts connect Google Calendar through TimeWren's own OAuth client, and each connection remembers which brand's client issued its tokens, so refresh, sync and webhooks use the same client.
- Outlook calendar through Microsoft Graph, shown only when the Microsoft client is configured.

### Changed

- Disconnecting Google Calendar or deleting the account revokes the Google grant only when no other connection (any user, any brand) uses the same Google account. Otherwise the connection is removed locally only, so one user's disconnect cannot break another user's calendar sync. Revocation runs after the local delete is committed, and logs only a status code and a fixed reason.
- Reconnecting within seconds of a disconnect may need a second reconnect, because Google applies a revocation with a delay.

### Database

- `0164_calendar_oauth_brand` and `0165_calendar_provider_account_sub`: two additive, re-runnable columns on `calendar_connections`.

## [0.37.2] - 2026-11-23

### Changed

- Sending an invoice by mail through Billy or Dinero checks the confirmed invoice on the server (number, total incl. VAT, currency, line count and recipient) and runs one send at a time per invoice, so a double click or a retry cannot mail the customer twice. When the provider's answer is unclear (timeout or server error), further sends are blocked until the user marks whether the provider sent it. The send dialog shows the line count.
- The invoice sync only removes a link on a 404 when the invoice was exported to the same accounting account, and releases drafts that were deleted in Billy or Dinero so they can be exported again.

### Fixed

- Time entries saved from a timer get a start time that matches their hours (start = end minus hours) when the timer was resumed or had time added. Before, the entry kept the last resume time as its start, so it showed at the wrong time in reports and the timeline, and the stability watch flagged it. Manual, API and import entries are not changed.
- `updated_at` on time entries is set on every update, so desktop sync and conflict checks see edits made by billing, prepaid packages, approvals and quick edits.
- Umami tool events work behind the same-origin Cloud proxy.
- The synthetic checks keep running when the runner's package sources or network hiccup, and only fail when production does.

### Security

- Dependency updates: tiptap patch releases (web) and Sentry, TanStack Query, zustand and Tailwind patch releases (browser extension).

## [0.37.1] - 2026-11-22

### Changed

- "I am VAT registered" turns on by itself when a Danish company enters a full CVR number, until the user makes their own choice. Without a CVR it stays off, and a choice the user has made is never overridden. A company profile update that leaves out `vatRegistered` (web or device API) no longer stores `false`; it follows the same rule. Migration `0163` adds `company_profiles.vat_registered_chosen` and marks existing profiles as chosen when they are already VAT registered or already have a full CVR number, so their stored setting stays as it is.
- The invoice send dialog says "Amount (no VAT)" when the invoice has no VAT line.
- The desktop app is no longer labelled beta.

## [0.37.0] - 2026-11-22

### Added

- Add a download page that detects the visitor's device and points to the right app: iOS (App Store), Android, macOS, Windows and the browser extension, for both TimeTrack and TimeWren. TimeWren's desktop links now point to TimeWren's own release channel instead of TimeTrack's.
- Give the device API (`extension.*`) the procedures desktop needs to match the web app: invoice VAT totals, PDF link, delete, credit notes, mail status and an optional recipient on send; accounting integration status and export options; user and company settings; task delete, subtasks and assignee; organization members and `device.me`. All of them call the web app's own procedures with the same access checks.
- Remind the user when a timer has run for 10 hours.

### Changed

- Rework the TimeTrack and TimeWren landing pages.
- TimeWren sets currency and country from the sign-up language, shows the CVR lookup only for Danish organizations, and every new workspace (also extra workspaces and the demo) gets the same region defaults. Draft numbers follow the language, and new Danish organizations get invoice numbers without a prefix.
- Require company details before an organization's first invoice on the web. The desktop app, the API and existing organizations are not affected.
- Make the client optional on new time entries, like the timer; a new client counts as active only. Danish sentence case for headings and buttons. Hide team overview and resource plan in one-person organizations.
- Recurring-invoice reminders, scheduled report mails and shared report links use the organization's currency.
- Calculate invoice VAT in one place for both PDF engines, the send dialog and the device API.
- Read the VAT period from the organization's company profile (falling back to the user's own setting), so the VAT overview shows the period chosen under Settings → Company.
- New company profiles inherit the user's "has employees" choice. Migration `0162` drops the default on `company_profiles.has_employees` and clears it where the profile said no but its creator's user row said yes.
- Email activity in an organization hides the user's personal account mails (welcome, sign-in, magic link and similar) and checks invoice module and client access for every business mail, so a member with restricted client access does not see other clients' mails.
- Speed up the time entry list (about 17 ms to 9 ms on the reference data set).

### Fixed

- Accept non-EU tax numbers on foreign clients (for example a US EIN). The EU VAT format is only checked for clients in EU member states.
- The device PDF route now has the same module and role checks as the web PDF route.
- Deleting draft invoices and creating credit notes check client access; subtasks follow the organization.
- Close the long-timer reminder when the time tracking bar unmounts.
- Alert on Valkey only after 60 seconds without a connection, return 204 for aborted CSP reports, and run each cron job once at a time.

## [0.36.1] - 2026-11-22

### Security

- Upgrade Better Auth to 1.7.27. It closes an account takeover in the Expo integration (GHSA-4wq4-2ppv-q3hg, critical), a flaw in phone number sign-in (GHSA-q747-mqgr-4gh7) and the Magic Link and OAuth state takeover (GHSA-965c-763c-88jm). No database changes. Magic links and social sign-ins that were in progress during the upgrade must be started again.

## [0.36.0] - 2026-11-22

### Added

- Add Danish pages with the number of working days and working hours for 2024-2028: one page per year (`/arbejdsdage-<year>`), one per month (`/arbejdsdage-<year>/<month>`) with a day-by-day table and hours at 30-40 hours a week, and one per year with working hours (`/arbejdstimer-<year>`). A hub at `/arbejdsdage` links to all of them, and they are in the sitemap. The existing 2026 and 2027 pages keep their URLs.

## [0.35.2] - 2026-11-22

### Fixed

- Make the TimeWren.com marketing pages indexable by default. They sent `X-Robots-Tag: noindex, nofollow` unless `TIMEWREN_INDEXABLE=1` was set, so search engines dropped them. Set `TIMEWREN_INDEXABLE=0` to keep a staging host out of search results. The app and the Markdown representations stay noindex.

## [0.35.1] - 2026-11-21

### Fixed

- Make account deletion instructions available on TimeWren.com. The page explains how to request account deletion by email or from the app, what is deleted and what may be retained. It is available in English, Danish, German and Spanish.

## [0.35.0] - 2026-11-20

### Breaking

- The published image is built with the new `BUILD_PROFILE=selfhost`, which leaves the Cloud marketing site and the TimeWren website out of the build. The standalone output is about 31% smaller and the build uses less memory and time. The app and the instance pages (cookies, contact, download, account deletion, privacy, GDPR, terms and data processing) are unchanged. `NEXT_PUBLIC_MARKETING_URL` only enables marketing pages in a build made with `BUILD_PROFILE=full`, the default for `npm run build` and for TimeTrack Cloud (#1100). On a prebuilt image, `/` now redirects to the dashboard and marketing paths return 404 even with `NEXT_PUBLIC_MARKETING_URL` set.

### Migration

- To keep marketing pages on a self-hosted instance, build the image yourself with `BUILD_PROFILE=full` (build argument) instead of using the prebuilt image.

### Added

- TimeWren Desktop business licence: 69 euros once, sold on timewren.com/desktop with Stripe Checkout in EUR (price found by lookup key `timewren_desktop_lifetime_eur`, no price ids in the code). The key is a `TW-` key and the mail is sent as TimeWren. Licences are not shared between brands: a TimeTrack key does not activate on timewren.com and a TimeWren key does not activate on timetrack.dk. No migration; see [docs/licensing.md](docs/licensing.md).

### Changed

- Upgrade note: without `redirect_uri`, device login now answers with the instance brand's scheme. A self-hosted instance that runs the default compose file has brand TimeWren and so answers `timewren://auth/callback`. Older TimeTrack Desktop builds send no `redirect_uri`; for them set `DEVICE_CALLBACK_URL=timetrack://auth/callback` or update the app. `timetrack://auth/callback` and `timewren://auth/callback` are always accepted as `redirect_uri`.
- New public demo sandboxes use English sample data and EUR, and keep the language selected by the visitor.
- App CI runs when its workflows change and reuses Docker build layers from GHCR (#1097, #1099).
- Manual Docker validation uses read-only GHCR access and can start with a fresh builder to measure registry cache reuse (#1099).
- Link time can move uninvoiced entries between a client's prepaid packages, with project and date filters, pagination, and a preview of the remaining balance and any billable overflow (#1235).

### Fixed

- Device login (`/api/ext/device/approve`, `/api/desktop/auth/approve`) sends the app reply to the scheme the client asks for with `redirect_uri` (`timetrack://` or `timewren://`), validated against the existing app-scheme allowlist. A missing or unknown value falls back to the instance brand, so TimeWren desktop and mobile can sign in to TimeWren Cloud and self-hosted instances; web URLs and other schemes are never used.
- Cloud onboarding waits for the workspace subscription before opening dashboard pages. The core-flow browser test also verifies client creation for a regular user whose session has no active organization (#1037).
- Cloud onboarding offers a retry when workspace access, subscription, or plan options cannot be loaded.


- Initialize empty databases from versioned SQL, restore test-account flags from the audit log when a migration creates the flag column, and from the older metadata marker plus a latest audit entry when a database that recorded 0160 still has every flag at its default (saved flags are never lowered or rewritten, whichever migration command or versioned SQL runs), and run migrations in both database CI jobs (#1119).
- Preserve Cloud editorial claims, article attribution, and social cards with runtime marketing URLs, and limit the Cloud agreement PDF to Cloud instances (#1017).
- Use runtime URLs and branding metadata on opted-in marketing pages, preserve Cloud policies on Cloud domains, and pin desktop downloads to the build configuration (#1017).
- Render self-hosted instance pages and crawler metadata with the running URL and brand. Require marketing opt-in on self-hosted domains, direct legal and support questions to the instance operator, and keep desktop downloads consistent across runtime brand changes (#1017). Every `timetrack.dk` subdomain (including `beta`) counts as TimeTrack Cloud.
- Prepaid time moves show each card’s rounded amount, exclude locked periods, and acquire card locks in a consistent order (#1238). The preview credits back only balance-funded hours and shows recorded time for entries without a card. Prepaid time writes acquire card locks before updating tasks or shifting segments, and edits lock multiple cards and tasks in ID order. Editing and deleting time entries now use the same lock order as task deletion, including entries without a prepaid package. Extension timer saves and desktop entry creation lock cards before timer or task rows. Stale desktop updates return the current server entry even when their task was deleted.
- Include hours from the entire final day on recurring invoices, store timesheet grid dates at UTC midnight, and match desktop Stripe updates to the affected subscription. Signed Alunta redeliveries can retry recorded failures after the normal delivery window. Billy and Dinero deduplicate identical signed deliveries (#1123).

- Use Danish calendar dates throughout the timesheet, check the current Alunta subscription before replaying a delayed payment failure, and allow signed Billy and Dinero payment deliveries to retry after the external invoice is linked (#1123).

- Apply Danish week boundaries to timesheet approval and edit locks, and read list and board tasks in bounded pages (#1123).

- Show tasks as each page loads, use task cursors that tolerate insertions and deletions, and apply REST task sorting and pagination in the database. Use Danish dates for the rolling timesheet lock and weekday auto-lock (#1123).
- Document and test how explicit-locale translations choose the brand on static pages and shared multibrand instances (#1133).
- Keep TimeWren Cloud on its governing Stripe subscription when payment is overdue, reject overlapping checkout requests, and process Stripe calls and billing emails outside webhook database transactions (#1228).
- Protect TimeWren seat purchases during webhook sync, retry cancellation emails on Stripe redelivery, and preserve TimeTrack dashboard payment grace (#1228).
- Correct the translation catalog path in the strategy docs and compare TimeTrack marketing snapshots using normalized DOM (#1132, #1134).
- Welcome and trial-ending emails, including Alunta reminders, continue when the test-account lookup fails. Lifecycle and mail transport logs omit recipient addresses, message contents, and raw delivery errors, including when Resend SDK debugging is enabled (#1226).

## [0.34.1] - 2026-11-18

### Fixed

- TimeWren Cloud's Stripe Checkout page shows TimeWren as the merchant name instead of the Stripe account's name (#1233).

## [0.34.0] - 2026-11-18

### Added

- TimeWren Cloud takes payment: Personal, Solo, Team and Business through Stripe Checkout in EUR with VAT handled by Stripe Tax, a 14-day trial on Solo, Team and Business, and the Stripe customer portal for plan, seats, card and invoices. Self-hosted installs and TimeTrack Cloud are unchanged (#1227).
- Six Danish TimeTrack calculators for overtime, holiday pay, flex balances, invoice rounding, project budgets, and effective hourly rates (#1219).

### Changed

- Sending an invoice from the web app now asks for confirmation first and shows the invoice number, client, recipient, total and due date. This covers the invoice list and page, the create-invoice panel, "approve and send" on prepaid renewal requests, and mail through Billy and Dinero (#1224).
- Admin business metrics (MRR, ARR, signups, active organizations, trials) leave out test and demo accounts by default, with a toggle to show them. Test accounts no longer receive lifecycle e-mails (#1225).
- TimeTrack’s homepage and working-hours pages make time tracking, monthly norms, and calendar assumptions easier to find (#1219).

### Migration

- 0160 and 0161 add `organizations.is_test_account` (default false) and a table of Alunta IDs kept from deleted test accounts. Both are additive and run at startup (#1225).

### Fixed

- Release images are tagged on Docker Hub (`mahoje/timewren`) as well as GHCR (#1218).

### Security

- `invoices.sendEmail` checks the member's client access, as the other invoice procedures do (#1224).
- Trivy ignores CVE-2026-112366 in picomatch (no fixed release; only reached from build tooling with fixed patterns) until 2026-12-31 (#1221).

## [0.33.0] - 2026-11-17

### Added

- A public demo mode (`DEMO_MODE=1`) for demo.timewren.com: one-click demo accounts with invented clients, time, klippekort and invoices, a banner, no outgoing e-mail, and an hourly cleanup of demo accounts older than 24 hours (#1206, #1214).

### Changed

- The app version is read at runtime instead of being baked into the build, and the shared client bundle is smaller: about 48 % less initial JavaScript on the front page and 42 % on the dashboard (#1205).
- The TimeWren name policy in TRADEMARK.md and the AGPL section 7 app store permission for the mobile app are approved and no longer drafts (#1196, #1197).
- Runtime dependency updates, including the AWS SDK, Sentry and React Email (#1192, #1193).

### Fixed

- Deleting an account no longer fails when the account has used klippekort (#1208).
- Outgoing e-mail through Resend times out after 15 seconds instead of hanging (#1203).
- Alunta: GET requests are retried on 5xx, 429 and network errors, but not on our own timeout, and 429 counts as an upstream error (#1191, #1201).
- Rate limits return 429 instead of a server error, server-side error messages get readable titles in Sentry, and the weekly time report page no longer has a week number mismatch between server and browser (#1191).

### Security

- Team live timers and time entry templates only show data from your own organisation (#1209).

## [0.32.0] - 2026-11-13

### Added

- The browser extension can connect to your own server: a server field at sign-in and in settings, tokens bound to the server, and a `/.well-known/timetrack.json` discovery endpoint (#916, #1186).

### Changed

- The resource plan is open on every plan; no feature is locked behind a plan tier (#1010, #1175).
- One wording for the trial everywhere: 30 days free without a payment card, after which the account continues on the free plan (#1163, #1168).
- Licence and trademark texts: TRADEMARK.md hosting rule and Cloud names, an AGPL §7 app store permission for the mobile app (draft), and the desktop licence model on /desktop (#1176).
- The dashboard and admin no longer send server-only translation catalogues to the browser, about 170 KB less per page (#1182).
- Faster cash flow forecast (one query per type instead of one per client) and indexes for the invoice list and recent time entries (migration 0159) (#1181).

### Fixed

- Accounting integrations (Billy, Dinero, e-conomic) only retry idempotent requests, so a timeout can no longer create a duplicate invoice or contact (#1184).
- Timeouts on outbound calls (Alunta, push, Dokploy, Discord, Slack, Plausible, OpenAI) and a guard that skips a cron run while the previous run of the same job is still going (#1184).

### Security

- Next.js 16.4.6 (#1171).
- glob 14 and minimatch 11 for react-email and the Sentry bundler (#1178).
- Closed cross-tenant holes in CSV import, e-mail tasks, the extension, subtasks, absence requests and employee profiles; a portal domain can only be removed by the organisation that verified it; open redirects after portal login and sign-up are closed; magic link and SMS are rate-limited like password reset (#1187).

## [0.31.0] - 2026-11-11

The first versioned release. Production now follows `vX.Y.Z` tags instead of every merge to `main` (#1102, docs/RELEASING.md).

### Added

- Time tracking with a live timer, manual entries, a week view and a calendar.
- Clients, projects and prepaid hour packages ("klippekort") with balance alerts and a client portal.
- Invoices as PDF and through Billy, Dinero and e-conomic, with payment status synced back.
- Organisations with roles, team overview, approvals and an audit log.
- An MCP server with OAuth scopes for AI assistants.
- Self-hosting with Docker Compose: app, PostgreSQL and cron, no telemetry, all features open.
- Danish and English, plus beta translations that fall back to English.
- Prepaid integrity findings (time entries without a usage row) in the admin digest (#985).
- A stricter Content-Security-Policy sent as `Content-Security-Policy-Report-Only` next to the enforced policy, with a rate-limited `/api/csp-report` endpoint (#1158).
- A launch e-mail component for existing customers (#1146).

### Changed

- Faster client page, cron scans and client portal: N+1 queries removed and one new index (#1140).
- Invoice e-mails sent through `POST /api/invoices/[id]/send` are throttled per organisation (60 per hour) and fall back to the client's registered address when no recipient is given (#1154).
- Expected errors in the integrations and client portal APIs return proper tRPC codes instead of HTTP 500 (#1153).
- A user's primary organisation is picked by one shared rule (owner first, then oldest) in cron, inbound mail, webhooks and extension sign-in (#1151).
- `next build` no longer initialises better-auth or the database (#1130).
- Same-repository pull requests run `next build` on boat-large before merge (#1149, #1145).
- CI runs on warm Boat runners instead of a new VM per job (#1160).
- The Content-Security-Policy and the browser extension allow the self-hosted error reporting endpoint (#1161).
- Developer setup on Windows, agent docs and a `typecheck` script (#1129, #1152).

### Fixed

- Invoice status transitions are locked, so a concurrent issue and delete cannot both succeed, and `invoice.paid` from accounting sync marks invoices as paid (#1137, #1157).
- Time entries: lock checks on every change, copies keep approval status and cost rate; marking approved time as billed is still allowed (#1125).
- Recurring time entries and reminder e-mails are deduplicated and written atomically (#1124, #1141).
- Timesheet cell edits, the Effihub import and prepaid deletion are atomic (#1138).
- Module permissions are enforced on all reads and on e-mail templates, while time tracking can still pick tasks and prepaid packages (#1135).
- The Stripe webhook retries after failures (#1126).
- The TimeWren app's URL scheme is a trusted origin for TimeWren sign-in (#1109).

### Security

- Outgoing webhooks: the SSRF guard follows redirects, and retries back off (#1136).
- The Stripe webhook no longer logs licence keys or e-mail addresses (#1126).
- Invoice REST routes check module access, subscription and role like the tRPC API (#1127).
- Uploads have size, rate and pixel limits; the desktop and extension rate limiter uses the rightmost `X-Forwarded-For` hop; Discord account linking requires a verified e-mail (#1150).
- Self-hosting: the obsolete `docker-compose.prod.yml` with default secrets is removed, the Alunta webhook fails closed without a secret, and desktop licence endpoints are rate limited (#1128).
- CSV exports guard against spreadsheet formulas in one shared helper; numbers and phone numbers are unchanged, and XLSX text cells get no prefix (#1155).
- The owner's personal e-mail address is removed from the public code, `security.txt` reads the brand's contact (#1131).

### Migration

- One new index (expand-only), applied automatically at start-up (#1140).
