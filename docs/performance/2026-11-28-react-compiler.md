# React Compiler and View Transitions in the web app (#1360)

Tech radar move #8 ([tech-radar.md](../tech-radar.md)). The web app now builds with React Compiler 1.0 (`babel-plugin-react-compiler`) in **annotation mode**, and the timer bar, kanban board and calendar day/week switch use React 19.3 `<ViewTransition>`. Nothing was deployed.

## What changed

- `next.config.ts` sets `reactCompiler` from `src/lib/react-compiler-config.ts`. `REACT_COMPILER` picks the mode at build time: `annotation` (default), `infer` or `off`. An unknown value fails the build rather than building another mode. `REACT_COMPILER_RUST=1` also turns on Next.js' experimental Rust port (`experimental.turbopackRustReactCompiler`). The Dockerfile takes `REACT_COMPILER` as a build argument, so self-hosters building their own image can switch it off. `panicThreshold` is `none`: a component the compiler can't analyse is left exactly as written.
- `"use memo"` is on Hjem (`dashboard/page.tsx` and the four `Home*` components it renders), Overblik (`dashboard/overblik/page.tsx`) and the Time page (`TimePage`, `InlineHoursEdit`, `InlineDescriptionEdit`): 10 functions, all compiled without bailouts.
- `scripts/react-compiler-report.mjs [--mode infer|annotation] [--list] [--json out.json]` runs the compiler over `src/` with the same options and lists what it skips and why. It uses Next.js' bundled Babel, so it needs no extra packages.
- View transitions (`src/lib/view-transitions.ts`, CSS in `globals.css`):
  - **Calendar**: the previous/next/today buttons switch the day or week in a transition tagged `calendar-next` or `calendar-prev`, and the grid slides in that direction. A slide needs the new week's data already in the cache, otherwise the grid gives way to the spinner as before. The calendar therefore prefetches the neighbouring day or week when an arrow gets hover or focus, and on every click it prefetches the step after (the pointer stays on the arrow). Both use the normal 5 minute `staleTime`.
  - **Timer bar**: the start/pause button cross-fades, and save/reset pop in and out. Zustand updates through `useSyncExternalStore`, which always renders synchronously, so the buttons render from `useDeferredValue` copies of the timer state. The handlers still read the store.
  - **Kanban**: cards slide to their new place after Alt+arrow moves and "Skift status". A pointer drag already has dnd-kit's own animation, so it is unchanged: the board only renders from a deferred copy of the rows while a keyboard or menu move is active, and otherwise renders the rows directly as before.
  - `prefers-reduced-motion: reduce` turns every view-transition animation off. Browsers without the View Transitions API skip them.

## Measurements

Run on agent-worker (16 CPUs) on 2026-11-28 and 29, with `BUILD_PROFILE=selfhost`, `SENTRY_DISABLED=1`, `CI_SKIP_TYPECHECK=true` (the type check doesn't depend on the compiler) and a cold `.next` for every build. The machine was shared with other agent jobs: the load average ran from 10 to 90, so wall-clock times are noisy. Build CPU time (user + sys of the whole build) is the steadier number.

### Build

| Mode | Builds | CPU s (each) | CPU s (mean) | Wall s (median) | Compiled functions in client JS |
| --- | ---: | --- | ---: | ---: | ---: |
| off | 3 | 1157, 1187, 1133 | 1159 | 186 | 3 (from dependencies) |
| annotation | 3 | 1071, 1139, 1143 | 1118 | 186 | 37 |
| infer | 2 | 1085, 1210 | 1147 | 170 to 445 | 2177 |
| infer + Rust | 1 | 1125 | 1125 | 155 | 2256 |

"Compiled functions" counts `react.memo_cache_sentinel` in `.next/static/chunks`. **The compiler adds no measurable build time**: the spread between runs of the same mode (up to 125 CPU s) is larger than the difference between modes. Next.js only hands files with JSX or hooks to Babel, and Turbopack runs it in parallel.

### Bundle (first-load JS, gzip, `scripts/measure-first-load.mjs`)

| Route | off | annotation | infer | infer + Rust |
| --- | ---: | ---: | ---: | ---: |
| Dashboard median (all `/dashboard*` routes) | 640.2 KiB | 640.2 KiB | 672.9 KiB (+5.1%) | 677.6 KiB |
| `/dashboard` | 654.9 | 658.2 | 690.1 | 695.1 |
| `/dashboard/time` | 645.1 | 651.6 | 681.1 | 685.8 |
| `/dashboard/overblik` | 651.0 | 653.1 | 687.0 | 691.7 |
| `/dashboard/tasks` | 688.3 | 688.3 | 737.3 | 742.0 |

Memoisation code is not free: `infer` adds about 33 KiB gzip to every dashboard route.

### Interactions

`tests/perf/react-interactions.perf.ts` (config `playwright.perf.config.ts`) signs up a fresh account against a production build, creates a client, project and three entries, then measures with 4× CPU throttling. For every repetition it records React commits and the number of components that rendered (`tests/perf/react-hook.js` stands in for the DevTools hook and decides "rendered" as the DevTools profiler does), the longest event duration (INP proxy) and long-task blocking time (TBT proxy) within 1.5 s of the interaction. Medians over 2 to 3 builds per mode, 8 repetitions each (timer: start and pause are both samples).

| Interaction | Mode | Commits | Components rendered | Longest event ms (p75) | Blocking ms (p75) |
| --- | --- | ---: | ---: | ---: | ---: |
| Start/pause timer (Hjem) | off | 7 | 286 | 112 (176) | 52 (132) |
| | annotation | 6 | 251 (−12%) | 96 (136) | 30 (55) |
| | infer | 6 | 222 (−22%) | 104 (120) | 33 (52) |
| Edit hours inline (Time page) | off | 16 | 371 | 216 (264) | 10 (19) |
| | annotation | 15.5 | 274 (−26%) | 160 (336) | 2 (56) |
| | infer | 16 | 244 (−34%) | 232 (248) | 9 (39) |
| Drag a widget (Overblik) | off | 13 | 388 | 108 (128) | 26 (79) |
| | annotation | 13 | 326 (−16%) | 100 (136) | 56 (69) |
| | infer | 13 | 250 (−36%) | 116 (136) | 44 (56) |

The single infer + Rust build rendered the same component counts as infer (222/244/250), as expected for the same transform.

Reading the numbers:

- **Commit counts don't change**, and they shouldn't: commits follow state updates. What the compiler removes is re-rendering of children whose props didn't change, and that drops by 12 to 26% in annotation mode and 22 to 36% in infer mode.
- **Latency and blocking time do not show a reliable difference.** Most medians move by less than the spread between runs, and the load on the machine changed a lot between them. A cleaner number needs a quiet machine or a real-user INP field measurement after deploy.

## Rules of React check

`node scripts/react-compiler-report.mjs` in infer mode: 1,521 files, 1,192 functions compiled, 138 skipped in 138 files. Skipped functions run exactly as before. The reasons, most common first:

- 98 are syntax the compiler doesn't support yet: try/finally (31), expressions it can't reorder (29), conditional or logical expressions inside try/catch (14) and 24 others. These are not bugs. `TimeTrackingBar` is one (try/finally).
- 13 use a library the compiler marks as incompatible (React Hook Form's `watch`, TanStack Table).
- Genuine Rules of React hits: refs read during render (14), hooks passed as values (3), conditional hooks (2), a value modified after render (1), a variable used before it is declared (1), an existing `useMemo` the compiler can't preserve (4), and 2 files that disable a React lint rule. `use-calendar-drag.ts` is among them. In annotation mode, none of these are compiled. They're left as they are and listed for the infer follow-up.

A compiled component that is impure but not detected is a behaviour risk under `infer`: an example is `new Date()` called during render (the Time page's "Today" group label and Hjem's account age). The compiler memoises such a value with the inputs it can see, so after midnight "Today" can stay on yesterday until the data changes. The annotated components were checked for that, and the cases there are display-only and refresh with the data.

## Recommendation

1. **Keep annotation mode as the default** (this change). It has no measurable build-time cost, no bundle cost outside the annotated routes, and the fewest renders where the dashboard and Time page spend them.
2. **Move to `infer` in a follow-up** after an audit for impure render code (`new Date()`/`Date.now()` in render, `store.getState()` during render) and fixing or opting out (`"use no memo"`) the genuine Rules of React hits listed above. Weigh the 22 to 36% fewer renders against +33 KiB gzip on every dashboard route, and measure INP in the field before and after.
3. **Rust compiler**: it builds and gives the same output (2,256 vs 2,177 compiled functions, same render counts). It is experimental in Next.js 16.4, so trial it with `REACT_COMPILER_RUST=1` when it leaves experimental.

## Reproduce

```sh
# Coverage report
node scripts/react-compiler-report.mjs --mode infer --list

# Build one mode (repeat per mode with a cold .next)
REACT_COMPILER=annotation BUILD_PROFILE=selfhost SENTRY_DISABLED=1 \
  DATABASE_URL=postgres://test:test@127.0.0.1:1/test \
  BETTER_AUTH_SECRET=local-build-only-not-a-production-secret \
  NEXT_PUBLIC_BRAND=timetrack NEXT_PUBLIC_REGISTRATION_ENABLED=true \
  NEXT_PUBLIC_APP_URL=http://localhost:39360 npm run build
node scripts/measure-first-load.mjs first-load.json

# Interactions: serve .next/standalone (copy .next/static and public into it)
# on port 39360 against a migrated PostgreSQL, with
# NEXT_PUBLIC_REGISTRATION_ENABLED=true and REQUIRE_EMAIL_VERIFICATION=true
# like the e2e web server, then:
PERF_BASE_URL=http://localhost:39360 DATABASE_URL=postgres://… PERF_REPS=8 \
  PERF_OUT=perf.json npx playwright test -c playwright.perf.config.ts
```

## Known issue found on the way (not caused by this change)

On the calendar, the first click on the previous/next arrow after the other arrow (or after page load) doesn't change the week; the second click does. It reproduces with the calendar page from `main`, so it isn't caused by #1360. It needs its own issue.
