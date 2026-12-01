# Tech radar: TimeTrack and TimeWren

Status: 28 November 2026. Applies to both brands (TimeTrack, timetrack.dk, and TimeWren, timewren.com, AGPL, self-hosted via `ghcr.io/timewren/timewren`), because they share one codebase. Covers the web app and API (this repo), the browser extension (`browser-extension/`), the Expo app (`timetrack-app`) and the Rust desktop app (`timetrack-desktop`).

The brief: find technologies worth swapping in, and new things worth building. Rewrite cost is deliberately ignored; the only question is whether a move makes the product faster, better or more capable. Alpha and beta technology is allowed. Faster runtimes and backend tooling are adopted early, after a supply-chain check. A simple setup beats more infrastructure.

Every statement about our stack was checked in the code at `origin/main` (`49929ee86`, web; `ceaec53`, app; `1027520`, desktop). Every statement about a technology's status links to a source read on 28 November 2026. Where sources disagreed, that is said.

## How to read it

| Ring | Meaning |
| --- | --- |
| **Adopt** | Do it. The gain is clear and the risk is low or understood. |
| **Trial** | Build a measured spike on a branch, then decide. |
| **Assess** | Worth understanding; no code yet beyond a reading or a tiny proof. |
| **Hold** | Do not start, or stop. Reason given. |

Quadrants: **Languages & frameworks**, **Platforms & data**, **Tools**, **Techniques & features**.

## Current stack (verified)

| Area | What we run today | Where it is |
| --- | --- | --- |
| Web framework | Next.js `^16.4.6` (Turbopack), React `^19.3.1`, App Router, standalone output | `package.json`, `next.config.ts` |
| Language | TypeScript `^7.0.2` (native `tsc`), strict | `package.json` |
| API | tRPC `^11.25.2` internally; hand-written REST `/api/v1/*` with `openapi.json`; MCP server on `/api/v1/mcp` via `mcp-handler` with 12 tools and OAuth (`@better-auth/oauth-provider`, `@better-auth/cimd`) | `src/app/api/v1`, `src/app/.well-known/oauth-authorization-server` |
| Data | PostgreSQL 18 (`postgres:18-alpine`), Drizzle ORM `^0.45.4` / drizzle-kit `^0.31.11`, 171 tables in one schema file, cuid2 ids | `docker-compose.yml`, `src/lib/db/schema.ts` |
| Realtime | Valkey 8 (`valkey/valkey:8-alpine`) pub/sub via `ioredis` for timer events and rate limiting; ElectricSQL client `^1.5.28`, used for one shape (`timer_states`); custom offline queue | `src/lib/realtime.ts`, `src/lib/valkey.ts`, `src/app/api/shapes`, `src/lib/offline` |
| Auth | Better-Auth `1.7.27` with passkey, Expo, OAuth provider and CIMD plugins | `package.json` |
| UI | Tailwind `^4.3.5` (PostCSS), shadcn "new-york" components, Lucide, Sonner, cmdk, Tiptap 3, dnd-kit | `components.json` |
| State | Zustand 5, TanStack Query 5 | `src/stores` |
| AI | `openai` SDK `^7.53.0`, default model `gpt-4o-mini`, per-user model setting; local speech helper | `src/lib/ai/openai.ts` |
| Mail, PDF | Resend + nodemailer, React Email; `@react-pdf/renderer` and `takumi-pdf` | `package.json` |
| Tests, lint | Vitest `^5.1.0` (happy-dom), Vite `^8.3.8`, Playwright `^1.65.1`, Biome `^2.6.8` | `package.json` |
| Runtime, image | `node:22-alpine`; the runner stage copies the standalone output **and** the full production `node_modules` (`deps-prod`) because `scripts/startup.sh` runs `tsx scripts/migrate.ts`; CI uses Node 22 | `Dockerfile`, `.github/workflows/checks.yml` |
| Observability | Sentry `~11.11.0` (errors only), `instrumentation.ts`, Grafana on the hosting side | `src/instrumentation*.ts` |
| Browser extension | Manifest V3, React 19, Vite `^7.3.8`, TypeScript `^5.9.3`, Electric client | `browser-extension/package.json` |
| Mobile | Expo SDK `~54.0.37`, React Native `0.81.5`, React `19.1.0`, expo-router 6, New Architecture on, MMKV 4, Nitro modules, uniwind, Jest + jest-expo, ESLint; no widgets, Live Activities, Watch or App Intents | `timetrack-app/package.json`, `app.config.ts` |
| Desktop | Rust workspace (`tt-core`, `tt-data`, `tt-tracker`, `tt-matcher`, `tt-ai`, `tt-app`), GPUI through `gpui-kit =0.8.1` pinning `gpui-pre =0.3.10`, local LLM via `llama-cpp-2`, SQLite via `rusqlite`; legacy Tauri app still in `src-tauri/` | `timetrack-desktop/Cargo.toml` |

Measured facts we already have: the local runner image was about 1.6 GB after the November slimming (`docs/performance/2026-11-04-js-and-runner.md`), of which about 1.4 GB is `node_modules`; a full Next build peaks around 12 GB RSS and takes 3 to 5 minutes (`docs/research/2026-11-18-selfhost-image-measurement.md`).

---

## Languages & frameworks

### Adopt

**Expo SDK 58 (mobile)**
- *What:* the current Expo SDK (React Native 0.88, React 19.3), released 15 October 2026. SDK 55 removed the Legacy Architecture, SDK 56 made Expo UI (SwiftUI and Jetpack Compose) and iOS widgets stable and Hermes v1 the default, SDK 58 added Android widgets to `expo-widgets`, `expo-app-intents` (alpha), stable Expo Router data loaders and iOS 27 scene lifecycle. Sources: [SDK 55](https://expo.dev/changelog/sdk-55), [SDK 56](https://expo.dev/changelog/sdk-56), [SDK 58](https://expo.dev/changelog/sdk-58).
- *Today:* SDK 54 / RN 0.81, four SDKs behind. The app already ships its own UIScene plugin (`plugins/with-uiscene.js`) for the iOS 27 SDK.
- *Gain:* everything in "Timer everywhere" below depends on it: widgets, Live Activities, App Intents, native SwiftUI/Compose controls, Hermes v1 speed and smaller OTA updates (bytecode diffing, SDK 55). Precompiled iOS packages shorten clean builds by about 16% (SDK 56).
- *Maturity:* stable. *Risk:* SDK 56 had a Hermes v1 memory regression with reanimated/worklets that Expo says is fixed in 57+, so jump straight to 58. libSQL support in `expo-sqlite` was removed in 58 (we do not use it). Supply chain: first-party Expo packages, no new vendors.
- *Recommendation:* Adopt. One upgrade branch, SDK by SDK in commits, released as one build.

**React Compiler in the web app**
- *What:* automatic memoisation; React Compiler 1.0 is stable and Next.js 16 made `reactCompiler` a stable option ([Next 16 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16), [React Compiler 1.0](https://react.dev/blog/2025/10/07/react-compiler-1)). Next.js 16.4 adds an experimental Rust compiler (`turbopackRustReactCompiler`) ([Next.js 16.4](https://nextjs.org/blog/next-16-4)).
- *Today:* not enabled in `next.config.ts`; the Expo app already uses it (default since SDK 54).
- *Gain:* fewer re-renders in the dashboard, timer, calendar and grid widgets, where we have the heaviest client components; less hand-written `useMemo`/`useCallback`. The November Lighthouse runs showed mobile TBT around 500 ms, so interaction cost is real.
- *Maturity:* stable (Babel), experimental (Rust). *Risk:* the Babel plugin costs build time; measure. No new third-party vendor (Meta).
- *Recommendation:* Adopt the Babel compiler with an annotation-mode rollout on the dashboard first; trial the Rust variant when it leaves experimental.
- *Status (#1360):* enabled in annotation mode on Hjem, Overblik and the Time page; no measurable build-time cost. Numbers and the `infer` follow-up: [performance/2026-11-28-react-compiler.md](performance/2026-11-28-react-compiler.md).

**React 19.3 `<ViewTransition>`**
- *What:* stable View Transitions in React 19.3, 9 September 2026 ([React 19.3](https://react.dev/blog/2026/09/09/react-19-3)). Browsers without the API just skip the animation.
- *Today:* we already run React `^19.3.1`; not used.
- *Gain:* animated timer start/stop, list reordering on the tasks board, calendar navigation and page transitions without a motion library. Cheap polish that both brands see.
- *Maturity:* stable. *Risk:* animations only fire inside transitions; respect `prefers-reduced-motion`.
- *Recommendation:* Adopt on three surfaces (timer bar, kanban, calendar week switch).
- *Status (#1360):* in use on those three surfaces, off under `prefers-reduced-motion`.

### Trial

**Temporal API for time maths**
- *What:* the new date/time standard. On by default in Node.js 26 ([Node 26 LTS](https://www.vilvaathiban.com/blog/nodejs-26-lts-october-2026-which-node-version-to-use-new-release-schedule)), shipped in Chrome 144 and Firefox 139; Safari has it in Technology Preview and the Safari 27.3 beta notes list it ([interop issue](https://github.com/web-platform-tests/interop/issues/1381)).
- *Today:* `date-fns` 4 plus a separate CI pass with `TZ=Europe/Copenhagen` to catch DST bugs.
- *Gain:* time tracking lives on durations, time zones and DST edges (overtime, holidays, payroll export, rounding). `Temporal.ZonedDateTime` and `Temporal.Duration` remove whole bug classes rather than testing for them.
- *Maturity:* standard (Stage 4), server-ready on Node 26; browser needs a polyfill until Safari ships. *Risk:* polyfill size on the client; keep it server-side first.
- *Recommendation:* Trial on the server (payroll export, overtime ledger) after the Node 26 move.

**GPUI with an up-to-date gpui-kit (desktop)**
- *What:* Longbridge's `gpui-kit` is at 0.11.0 and `gpui-pre` at 0.3.14 (23 November 2026) ([gpui-kit](https://crates.io/crates/gpui-kit), [gpui-pre](https://crates.io/crates/gpui-pre)). Zed reportedly plans to split GPUI into its own repo and publish a fresh `gpui` crate (official crate still 0.2.2 from October 2025) ([crates.io/gpui](https://crates.io/crates/gpui); the split is reported by [AlphaSignal](https://alphasignal.ai/news/zed-breaks-gpui-out-of-its-editor-monorepo-into-a-standalone-rust-package) only, unverified).
- *Today:* `gpui-kit =0.8.1`, three minors behind.
- *Gain:* bug fixes and components we would otherwise build ourselves; staying close to upstream makes the later move to the official crate small.
- *Maturity:* pre-1.0, moves fast. *Risk:* single-maintainer publisher for `gpui-pre`; do not mix with the `gpui-unofficial` lineage. Pin exact versions as today and review the diff on each bump.
- *Recommendation:* Trial a bump to 0.11 on a branch with the screenshot test; keep Tauri (2.13 stable, [crates.io](https://crates.io/crates/tauri)) only as the legacy build.

### Assess

**oRPC as a single contract for internal RPC and the public API**
- *What:* typed RPC with first-class OpenAPI 3.1 output; compared against tRPC 11.29 in November 2026 ([oRPC comparison](https://orpc.dev/docs/comparison)).
- *Today:* tRPC for the app, plus a separately written REST API and `openapi.json` for integrations and MCP. Two code paths for the same operations.
- *Gain:* one definition that serves the web, mobile, MCP and the public API docs; fewer drift bugs between `/api/v1` and tRPC.
- *Maturity:* stable, smaller ecosystem. *Risk:* a 2026 stored-XSS advisory in `@orpc/openapi`'s reference plugin ([GitLab advisory](https://advisories.gitlab.com/pkg/npm/@orpc/openapi)); migration touches the mobile app too.
- *Recommendation:* Assess by porting one resource (time entries) in a spike and comparing generated OpenAPI against today's file.

### Hold

**TanStack Start (instead of Next.js)**
- 1.0 has been stable since 13 October 2026 ([TanStack blog](https://tanstack.com/blog/tanstack-start-1-0)), and it is a good framework. But our needs (i18n with next-intl across 20 locales, fumadocs for the TimeWren docs, image optimisation, standalone output, a self-host build profile) are all met by Next 16.4, and the gains we want (speed, smaller image) are available without a framework swap. Revisit only if Next's build memory or image size cannot be fixed with the moves below.

**Effect**
- Powerful, but it would change how every router and job is written for no user-visible gain. Hold.

---

## Platforms & data

### Adopt

**Node.js 26 LTS**
- *What:* Active LTS since 28 October 2026 (26.13.0), supported to April 2029; Temporal on by default; type stripping is stable and the only TypeScript mode ([Node 26 LTS](https://www.vilvaathiban.com/blog/nodejs-26-lts-october-2026-which-node-version-to-use-new-release-schedule), [type stripping on 22/24/26](https://dev.to/fabwaseem/run-typescript-in-nodejs-without-a-build-step-type-stripping-tested-on-node-22-24-and-26-430a)).
- *Today:* `node:22-alpine` in the Dockerfile and `node-version: 22` in CI. Node 22 is in maintenance until April 2027.
- *Gain:* newer V8, native `.ts` execution for `scripts/` (lets us drop `tsx` from the runtime image, see "Lean runtime image"), Temporal, and a support window that self-hosters can trust. The November self-host measurement already ran on Node 24 without trouble.
- *Maturity:* stable. *Risk:* native modules (`sharp`) must have prebuilt binaries for 26 on musl; check in the spike. Official Node image, no new vendor.
- *Recommendation:* Adopt: Dockerfile, CI, `engines`, docs for self-hosters.
- *Status:* done in #1356 (Node 26.13 in the image, sharp on musl verified). The browser extension and video workflows stay on Node 22 for now; they have their own lockfiles.

**Valkey 9.x**
- *What:* 9.1 (May 2026) added database-level ACLs and TLS reload; 9.2 (18 November 2026) adds forkless snapshots and conditional `EXEC` ([Linux Foundation, 9.2](https://www.linuxfoundation.org/press/valkey-9.2-lowers-cost-of-ai-workloads-on-existing-infrastructure-alongside-new-distributed-kv-caching-capability), [9.2.0 release](https://github.com/valkey-io/valkey/releases/tag/9.2.0)).
- *Today:* `valkey/valkey:8-alpine` in the self-host compose.
- *Gain:* forkless snapshots remove memory spikes on small self-host boxes; DB-level ACLs let a self-hoster share one Valkey safely. Drop-in for our pub/sub and rate-limit use.
- *Maturity:* stable (use 9.1.x now, 9.2 after its first patch). *Risk:* low; Linux Foundation project.
- *Recommendation:* Adopt `valkey:9.1-alpine` in compose files and Helm chart.

### Trial

**TanStack DB 1.0 on top of Electric (local-first web and extension)**
- *What:* typed client collections with live queries and optimistic writes, synced from Electric shapes; 1.0 RC1 on 29 October 2026, SQLite-backed persistence and offline since 0.6 ([TanStack DB RC1](https://x.com/tan_stack/status/2115848459479863667), [npm electric-db-collection](https://www.jsdelivr.com/package/npm/@tanstack/electric-db-collection)).
- *Today:* Electric syncs only `timer_states`; lists go through tRPC + TanStack Query with manual invalidation (`src/lib/query-invalidation.ts`), and offline writes use a home-grown queue (`src/lib/offline/queue.ts`, `replay.ts`).
- *Gain:* instant time-entry list, week view and klippekort balance (local queries, no spinner), true offline editing, multi-tab and multi-device consistency without invalidation code. Writes keep going through our API, so permissions and the rate hierarchy stay server-side. Electric is already deployed, so no new service.
- *Maturity:* RC. *Risk:* ownership churn: TanStack DB's team joined Neon (August 2026) and Electric joined Databricks (August 2026) ([TanStack DB coverage](https://daily.dev/posts/tanstack-db-1-0-rc1-going-all-in-on-oracles-x6x3s3ngr), [Durable Streams timeline](https://electric.ax/blog/2026/01/22/announcing-hosted-durable-streams)). Both remain open source (Apache-2.0) and self-hostable; pin versions.
- *Recommendation:* Trial on one view (Time page, current week) and measure time-to-interactive and offline behaviour against today.

**PowerSync for the mobile app's offline mode**
- *What:* the most mature RN/Expo sync engine with Postgres; JS SDK 2.0 on 29 July 2026, self-hostable ([PowerSync v2](https://releases.powersync.com/announcements/v2-0-of-powersync-javascript-sdks)).
- *Today:* the app has an offline mode (`src/app/settings/offline.tsx`) built on MMKV and its own queue.
- *Gain:* a SQLite replica on the phone, so the app opens and works in a basement or on a train, with conflict handling done by a tested engine.
- *Risk:* a second sync service beside Electric (against "simple setup"). Compare first with TanStack DB's RN persistence (op-sqlite), which would keep one engine for web, extension and mobile.
- *Recommendation:* Trial only as the comparison point in the TanStack DB spike; prefer one engine.

### Assess

**Zero (Rocicorp)**
- Reported stable 1.0 in June 2026 ([InfoQ](https://www.infoq.com/news/2026/06/zero-version-1/)); queries run against a local replica with server-authoritative results. It needs its own `zero-cache` service fed by logical replication, and per Rocicorp's own docs it does not do offline writes and is a poor fit for native mobile ([when to use](https://zero.rocicorp.dev/docs/when-to-use)). That conflicts with our offline needs. Assess only if TanStack DB disappoints.

**PostgreSQL 19**
- Beta 1 was 4 June 2026 ([announcement](https://www.postgresql.org/about/news/postgresql-19-beta-1-released-3313/)). Relevant for us: `REPACK CONCURRENTLY`, parallel autovacuum, faster inserts with FK checks, `WAIT FOR LSN`. Several beta features were dropped before 19.0 ([field notes](https://devops-daily.com/guides/postgresql-19-field-notes)). Assess after 19.1; the upgrade path for self-hosters (major-version `pg_upgrade` in Docker) is the real work.

**Postgres-native search (ParadeDB `pg_search`)**
- BM25 and hybrid search in Postgres, supports 15 to 18 ([ParadeDB](https://docs.paradedb.com/deploy/self-hosted/extension)). Would give the command palette and "find that entry from March" proper ranking. Requires `shared_preload_libraries` and a custom Postgres image, which complicates self-hosting. Assess against plain `tsvector` first.

### Hold

**PGlite as the self-host database**
- Postgres in WASM, 0.4 in March 2026 ([PGlite 0.4](https://electric.ax/blog/2026/03/25/announcing-pglite-v04)). Single connection, 4 GB WASM memory limit, described as alpha for durability. A "one container, no Postgres" TimeWren is tempting, but not for business data. Good for tests and demos; hold for production.

---

## Tools

### Adopt

**Turbopack persistent build cache**
- `experimental.turbopackFileSystemCacheForBuild` since Next.js 16.3 (3 August 2026); vendor claims cached builds up to 5.5 times faster, provided `.next/cache` is restored ([Next.js 16.3 coverage](https://blog.codercops.com/blog/nextjs-16-3-turbopack-persistent-build-cache)). Not set in our `next.config.ts`. Our Dockerfile already mounts a cache at `/app/.next/cache`, so the flag mostly needs a stable cache key on the runners. Watch the reported stale-prerender case. Ties into #1099.
- Status (#1361): on by default since Next.js 16.4, so `next.config.ts` still does not set it. The PR builds now restore and save `.next/cache` on the runner host with a documented key; locally a cached build of the same commit compiled in 27 s instead of 7.3 min with identical route manifests (docs/ci.md, "Next.js build cache").

**Vite 8 (Rolldown) for the browser extension**
- Vite 8 ships Rolldown as its only bundler, with 10 to 30 times faster builds ([Vite 8](https://vite.dev/blog/announcing-vite8)). The web repo is already on Vite 8 (for Vitest); the extension is still on `vite ^7.3.8` with a `rollup` override and TypeScript 5.9. Upgrade both to match the main repo (Vite 8, TypeScript 7).
- Status (#1361): done. The extension builds with Vite 8.3.8 and TypeScript 7.0.2, without the `rollup` override; `vite build` went from about 7 s to about 2 s per browser.

### Trial

**Oxlint type-aware rules next to Biome**
- Type-aware linting stable since 22 July 2026, built on `tsgolint` and the TypeScript 7 Go compiler we already use ([comparison](https://jsmanifest.com/biome-oxlint-comparison-2026)). Keep Biome as formatter and main linter (Biome 2.6, October 2026); add Oxlint only for the rules Biome lacks, chiefly `no-floating-promises` and `no-misused-promises`, which catch real bugs in tRPC mutations and cron jobs.
- Status (#1361): in CI as `npm run lint:promises` (Oxlint 1.95). Server code and tests have no findings; 637 client findings, nearly all dropped query invalidations, are baselined and may only go down (docs/ci.md, "Promise lint (Oxlint)"). The Expo app is not covered yet.
- In the Expo app, ESLint 9 is end-of-life since 6 August 2026 (per the research summary; Expo's own `expo lint` still uses it). Trial `oxlint` with the community `expo-config-oxlint` preset to replace ESLint there.

**Vitest 5 Browser Mode for component tests**
- Vitest 5 (autumn 2026) made Browser Mode faster and added a trace view that replays each step ([Vitest 5](https://vitest.dev/blog/vitest-5.html), [InfoQ](https://www.infoq.com/news/2026/11/vite-5-release/)). Our component tests run in happy-dom; move the flaky DOM-heavy ones (drag and drop, Tiptap, calendar) to real Chromium without needing the full Playwright e2e stack.

**OpenTelemetry traces to our Grafana stack**
- Next.js emits OTel spans and `instrumentation.ts` is stable; export with `@vercel/otel` or the Node SDK to any OTLP endpoint ([Sentry guide](https://blog.sentry.io/nextjs-export-traces-opentelemetry/), [SigNoz guide](https://signoz.io/blog/opentelemetry-nextjs/)). Sentry stays errors-only, per the house rule. Traces go to Grafana (Tempo) on monitor. Self-hosters get the same thing by setting `OTEL_EXPORTER_OTLP_ENDPOINT`. Gain: we see which tRPC procedure or SQL query makes a page slow instead of guessing.

**Bun 1.4 as package manager and script runner in CI**
- Bun 1.4 (20 August 2026) was rewritten in Rust, claims Node 26.3 compatibility, and 1.4.4 added faster installs ([Bun 1.4](https://bun.com/blog/release-notes/bun-v1.4.0), [1.4.4](https://bun.com/blog/release-notes/bun-v1.4.4)). Reports of a "Bun 2.0" are not backed by any official release; ignore them. Trial `bun install` in CI and for `scripts/`, keep Node as the production runtime for Next (Next on Bun is not officially supported per the sources we found). Supply-chain check: `bun install` does not run dependency lifecycle scripts unless the package is listed in `trustedDependencies` ([Bun docs](https://bun.com/docs/install/lifecycle)), which suits our `--ignore-scripts` habit; still verify lockfile parity with `package-lock.json`.

### Assess

**Vitest for the Expo app**
- Expo's official path is still Jest (jest-expo needs Jest 30 on SDK 58). Community `vitest-native` and `vitest-expo` exist but are young ([vitest-native](https://github.com/danfry1/vitest-native/)). Assess once one of them has a few months of releases; one test runner across all repos would be nice but is not worth flaky tests.

### Hold

**Replacing Biome**
- Biome 2.6 does formatting and linting in one tool and we have custom copy and brand lint on top. Oxlint complements it (above); it does not replace it.

---

## Techniques & features

### Adopt

**Lean runtime image (standalone only)**
- *What:* make the runner stage ship `.next/standalone` plus a pre-bundled migration and cron script, not the whole production `node_modules`.
- *Today:* the runner copies `deps-prod` (`npm ci --omit=dev`, about 1.4 GB) because `startup.sh` runs `tsx scripts/migrate.ts`, which imports `src/lib`, and `tsx` and `drizzle-kit` are runtime dependencies.
- *Gain:* standalone Next images typically land around 150 to 290 MB ([measured examples](https://www.matthewswong.com/en/blog/nextjs-standalone-docker-image-size/)). For TimeWren that means a several-times faster first `docker pull`, faster upgrades and rollbacks for every self-hoster and for our own deploys, less registry storage, fewer CVEs to answer for.
- *How:* bundle `scripts/migrate.ts` and the cron entry with Rolldown or `bun build` into one JS file each (or run them with Node 26 type stripping if imports allow), run migrations with `drizzle-orm`'s migrator instead of `drizzle-kit`, move `tsx`/`drizzle-kit` to devDependencies, then consider a distroless or hardened Node base image (no shell: health checks must use `node -e "fetch(...)"`).
- *Risk:* low, fully testable with the existing `test:runtime-instance` script. *Recommendation:* Adopt, together with Node 26.
- *Status:* done in #1356: the self-host image went from 2.0 GB to 398 MB (516 to an estimated 131 MB download), see `docs/performance/2026-11-29-lean-runtime-image.md`. Distroless is the open follow-up.

**AI on a provider-agnostic layer, with EU and local models**
- *What:* Vercel AI SDK 6 (stable since 22 December 2025) with `ToolLoopAgent`, tool approval and a stable MCP client, plus official providers for OpenAI, Anthropic, Google, Mistral and any OpenAI-compatible endpoint ([AI SDK 6](https://x.com/vercel/status/2003162242620297682), [builder guide](https://chatforest.com/builders-log/vercel-ai-sdk-6-builder-guide/)).
- *Today:* direct `openai` SDK calls, default model `gpt-4o-mini` (two generations old), with a per-user model setting.
- *Gain:* (1) TimeWren self-hosters can point AI features at Ollama or any local OpenAI-compatible server, so no data leaves their box; (2) an EU option for Danish customers (Mistral Small 4, March 2026, Apache-2.0 open weights, $0.15/$0.60 per million tokens, [Mistral pricing](https://www.maximem.ai/blog/mistral-api-pricing-2026)); (3) the agent loop and tool approval we need for the assistant features below; (4) the same SDK runs on the phone with Apple's on-device model (`@react-native-ai/apple`, [repo](https://github.com/callstackincubator/ai)).
- *Risk:* the SDK is Vercel-maintained but provider-neutral and Apache-2.0. Persondata rules still apply: features that send customer text to a model need a clear opt-in and a model choice per organisation.
- *Recommendation:* Adopt: move `src/lib/ai/*` onto the AI SDK, replace the default model, add "local/EU/own key" to org settings.

### Trial

**MCP Apps on our MCP server**
- *What:* the first official MCP extension (26 January 2026, part of the 2026-07-28 spec): a tool can return an interactive HTML UI that Claude, ChatGPT, VS Code and Goose render in a sandbox ([SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp), [2026-07-28 spec RC](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/)).
- *Today:* 12 MCP tools returning text, with OAuth (open work in #912). Harvest (July 2026), Toggl, Clockify, Timing, Tyme and Rize all shipped MCP servers this year, so plain MCP is now table stakes.
- *Gain:* "show my week" renders an editable timesheet inside Claude; "how much is left on the bakery's klippekort" shows a gauge with a top-up button; "draft the invoice" shows the draft for approval. That is a step past every competitor we checked.
- *Risk:* hosts differ in support; the UI must also work as plain text. *Recommendation:* Trial with two app views (week timesheet, klippekort status).
- *Status (#1357):* the server announces the extension and serves two views as `ui://` resources: `week_timesheet` (editable through `update_time_entry`) and `klippekort_status` (gauges, invoice preview through the assistant). Both tools also return a text summary. The client's answer at `initialize` travels in the connection's `Mcp-Session-Id`, so the server stays stateless and two connections on the same key do not mix. Not yet rendered in a live Claude or ChatGPT session (needs a public instance), so which hosts show the HTML is still unmeasured. Hosts without the view show the text summary: one line per weekday (hours and entry count) or per package (remaining of total hours, percentage, level, expiry), followed by the data as JSON. Routines and the invoice-draft view are still open.

**Timer everywhere: Live Activities, widgets, App Intents**
- *What:* `expo-widgets` builds iOS widgets and Live Activities from Expo UI components, and Android home-screen widgets since SDK 58 ([docs](https://docs.expo.dev/versions/latest/sdk/widgets/)); `expo-app-intents` (alpha) exposes actions to Siri, Shortcuts and Spotlight ([docs](https://docs.expo.dev/versions/v58.0.0/sdk/app-intents/)); Voltra is the alternative with server-pushed Live Activity updates ([comparison](https://thereactnativerewind.com/issues/live-activities-in-react-native-expo-widgets-and-why-brownies-are-best-shared-with-friends)).
- *Today:* none of these exist in `timetrack-app`. Toggl has a Live Activity / Dynamic Island timer and Tyme rebuilt its Watch app and sped up Live Activities in September 2026 ([Tyme release notes](https://www.tyme-app.com/en/release-notes/)).
- *Gain:* the running timer on the lock screen and Dynamic Island, a home-screen widget with today's hours and the nearest klippekort balance, "Hey Siri, start timer for Bageriet". Our Valkey timer events can drive Live Activity push updates, so a timer started on the web shows on the phone.
- *Risk:* App Intents is alpha with breaking changes; widgets need a dev build. *Recommendation:* Trial right after the SDK 58 upgrade.

**Apple Watch companion**
- SwiftUI only (no RN on watchOS); `@bacons/apple-targets` adds a watch target that survives prebuild ([repo](https://github.com/EvanBacon/expo-apple-targets)). Start/stop and today's total. Trial after widgets, since it reuses the same intents.

**On-device models for private AI**
- iOS: Apple Foundation Models (iOS 26+, Apple Intelligence devices) via `@react-native-ai/apple`; Android: Gemini Nano via ML Kit GenAI Prompt API, still beta ([ML Kit GenAI](https://developers.google.com/ml-kit/genai)). Desktop: macOS 26 Foundation Models are reachable from Rust through community Swift shims such as `fm-rs` ([repo](https://github.com/maxi-tools/fm-rs)), which would give the desktop classifier a zero-download model on Macs instead of shipping a GGUF through `llama-cpp-2`.
- Gain: classify activities, clean up dictated descriptions and suggest projects without any data leaving the device, for free. Trial on desktop (macOS) first, where the classifier already exists.

**Nemhandel / Peppol e-invoicing**
- *What:* from 1 March 2027 Danish businesses are enrolled in Nemhandel by default and e-invoice becomes the first sending option (BEK nr 811 of 22 September 2026); OIOUBL 3.0 was cancelled in favour of Nemhandel BIS 4 on Peppol BIS 4 ([Peppol.nu, final rules](https://www.peppol.nu/en/news-items/oioubl-to-peppol-denmark-nemhandel-2027/), [Banqup](https://www.banqup.com/resources/blog/the-danish-pivot-why-an-e-invoicing-pioneer-is-rewriting-its-own-rulebook)). There is no general B2B mandate; the default just changes.
- *Today:* we create and send invoices ourselves and push to Billy, Dinero and e-conomic; no OIOUBL or Peppol output (searched `src/`; the only hit is `nemhandel.dk` in a sender-domain list). Kimai shipped a Peppol profile (January 2026) and Harvest UBL export (May 2026).
- *Gain:* invoices that land straight in the customer's bookkeeping system, which Danish customers will start to expect in 2027; also needed for public-sector customers (B2G is mandatory). For TimeWren, Peppol BIS is the pan-European format.
- *Risk:* an access-point provider is needed (a hosted Peppol API), which is a new data processor. *Recommendation:* Trial: generate OIOUBL 2.1 / Peppol BIS 3 XML first (no vendor), then pick an access point.
- *Status (#1359):* the XML download for OIOUBL 2.1 and Peppol BIS 3 is built and passes the official schematrons (14 fixtures, both formats; Peppol IDs are refused when they fail a check digit the Peppol schematron makes fatal). The access-point comparison and the rules for Billy, Dinero and e-conomic are in [integrations/einvoice.md](integrations/einvoice.md). Sending is still open.

### Assess

**Durable Streams for AI and assistant sessions**
- Electric's open HTTP protocol for resumable streams, 0.2.0 in January 2026 ([Electric](https://electric.ax/blog/2026/01/22/announcing-hosted-durable-streams)). Useful if the in-app assistant needs resumable, multi-device chat. Assess when the assistant exists; not before.

**Bun as the production runtime**
- Assess only after the Trial above; Node 26 is the safe default for Next.

---

## New features worth building

Ranked by value for a Danish freelancer or small agency, with the enabling technology.

1. **Timesheet autopilot.** Every evening the app proposes the day's entries from calendar events (we already sync Google, Outlook, iCloud and CalDAV), desktop activity, browser-extension tabs and, new, Linear/GitHub issues; each suggestion has a confidence score and a one-line reason, and only high-confidence ones are auto-applied (Rize's pattern, March and May 2026, [Rize](https://rize.io/changelog/rize-may-2026-roundup)). *Enablers:* AI SDK 6, on-device models on desktop/phone, Linear/GitHub integrations (Timing shipped Linear in February 2026, [Timing](https://timingapp.com/changes)).
2. **Timer everywhere.** Live Activity, Dynamic Island, widgets with klippekort balance, Siri/Shortcuts, Apple Watch. *Enablers:* Expo SDK 58, `expo-widgets`, `expo-app-intents`, Valkey push.
3. **TimeTrack inside Claude and ChatGPT.** Interactive timesheet, klippekort gauge and invoice draft as MCP Apps; plus scheduled routines ("every Friday: list unbilled hours and klippekort below 20%"). *Enablers:* MCP Apps, existing OAuth MCP server.
4. **In-app assistant with actions.** Ask "why is Project X over budget?", "log 2 hours yesterday on the website for Bageriet", attach a receipt photo and get an expense (Harvest AI, autumn 2026 beta, [Harvest](https://www.getharvest.com/blog/in-season-the-latest-from-harvest-fall-2026); Toggl's "time intelligence", September 2026). Every write goes through tool approval. *Enablers:* AI SDK 6 `ToolLoopAgent` + `needsApproval`, our tRPC procedures as tools, local/EU model option.
5. **E-invoice via Nemhandel/Peppol.** *Enablers:* UBL generation, Peppol access point.
6. **Instant and offline everywhere.** Lists that never show a spinner and keep working without network on web, extension and phone. *Enablers:* TanStack DB + Electric (one engine), optionally PowerSync on mobile.
7. **Private mode.** A setting that keeps all AI on device or on the self-hoster's own server. This is a clear positioning line against Clockify's screenshot-based monitoring (September 2026, [Clockify](https://clockify.me/help/whats-new)), and it fits TimeWren's self-host story. *Enablers:* AI SDK providers, Foundation Models, Ollama.
8. **Weekly grid with copy-last-week, hour goals and breaks.** Smaller items solidtime shipped this year (v0.14 timesheet grid, v0.18 breaks, v0.22 goals, [solidtime releases](https://github.com/solidtime-io/solidtime/releases)). The Expo app already has copy-week (`use-copy-week.ts`); bring the grid to web. *Enablers:* none new; ViewTransition for polish.

Already in place and therefore not proposed: org period locks (`org_period_locks`), an MCP server with OAuth, and calendar-based time suggestions with keyword rules (#523).

---

## Top 10 moves

Ranked by effect on users and on running both brands.

| # | Move | Ring | Repo | Why it ranks here |
| --- | --- | --- | --- | --- |
| 1 | **Timesheet autopilot** on a provider-agnostic AI layer (AI SDK 6, EU and local models, confidence scores) | Adopt + Trial | timetrack | Saves the user the most time every single day; the strongest AI differentiator; local models make it work for TimeWren self-hosters. |
| 2 | **Upgrade the Expo app to SDK 58** | Adopt | timetrack-app | Four SDKs behind; unlocks widgets, Live Activities, App Intents, Expo UI, Hermes v1. |
| 3 | **Timer everywhere: Live Activities, widgets, Siri** | Trial | timetrack-app | The timer is the product's heartbeat; competitors (Toggl, Tyme) already have it on the lock screen. |
| 4 | **Lean runtime image + Node 26 LTS** | Adopt | timetrack | From about 1.6 GB to a few hundred MB: faster self-host installs, upgrades and our own deploys; longer support window. |
| 5 | **MCP Apps and routines on the MCP server** | Trial | timetrack | Plain MCP is now table stakes; interactive UI in Claude/ChatGPT puts us ahead again. |
| 6 | **Local-first lists with TanStack DB + Electric** | Trial | timetrack | Instant UI and real offline across web, extension and later mobile, using a service we already run. |
| 7 | **Nemhandel/Peppol e-invoicing** | Trial | timetrack | Danish default changes on 1 March 2027; direct to the customer's bookkeeping; also covers EU for TimeWren. |
| 8 | **React Compiler + View Transitions in the web app** | Adopt | timetrack | Measurable interaction speed and polish with almost no product risk. |
| 9 | **Desktop: current gpui-kit and on-device Apple model** | Trial | timetrack-desktop | Keeps the GPUI app close to upstream and gives Mac users private AI classification without a model download. |
| 10 | **Faster toolchain: Turbopack build cache, Vite 8 in the extension, Oxlint type-aware rules (and Oxlint in the app)** | Adopt + Trial | timetrack | Shorter CI and fewer async bugs; small, contained changes. |

Next up after these: OpenTelemetry traces to Grafana, Valkey 9.1, Temporal on the server, the Apple Watch companion and oRPC as a single API contract.
