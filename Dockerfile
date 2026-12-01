# syntax=docker/dockerfile:1.7
# Dockerfile for TimeWren / TimeTrack production and self-hosting
# Optimized for Next.js 16 with Turbopack

# Node 26 is Active LTS (support to April 2029, #1356). sharp ships prebuilt
# musl binaries (N-API), so no native build step on alpine.
FROM node:26-alpine AS base

# Install dependencies only when needed (full deps for building)
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Accept build arguments for NEXT_PUBLIC_* variables
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_MARKETING_URL
ARG NEXT_PUBLIC_BRAND
ARG NEXT_PUBLIC_DESKTOP_RELEASES_REPO
ARG NEXT_PUBLIC_REALTIME_ENABLED
ARG NEXT_PUBLIC_UMAMI_SCRIPT_URL
ARG NEXT_PUBLIC_UMAMI_COLLECT_URL
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ARG NEXT_PUBLIC_PLAUSIBLE_SCRIPT_URL
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_BROWSER_ENABLED
# Git-SHA fra CI, så åbne faner kan opdage et nyt deploy (/api/version). Læses
# ved kørsel (src/lib/pwa/version.ts), ikke som NEXT_PUBLIC_*-define: en define,
# der skifter ved hvert commit, ugyldiggør Turbopacks build-cache. Her bruges
# den kun af de statisk prerenderede sider. Tom = Next' BUILD_ID bruges.
ARG APP_VERSION
# full = the whole app (Cloud, the default). selfhost = without the marketing
# and TimeWren site route groups: the image self-hosters run, about a third
# smaller standalone output and a shorter, lighter build (#1100). See
# docs/self-hosting.md, "Build profiles".
ARG BUILD_PROFILE=full
# React Compiler mode: annotation (default), infer or off (#1360). See
# docs/performance/2026-11-28-react-compiler.md.
ARG REACT_COMPILER=annotation
# Enabled only by CI, where the separate typecheck remains a deploy gate.
ARG CI_SKIP_TYPECHECK=false
ARG BETTER_AUTH_SECRET
ARG DATABASE_URL

# Set environment variables for production build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV BUILD_PROFILE=$BUILD_PROFILE
ENV REACT_COMPILER=$REACT_COMPILER
# APP_URL, MARKETING_URL and BRAND are read at RUNTIME (src/lib/runtime-env.ts,
# #1017): the args above are optional. Build without them for an image that
# takes the values from the container env; values given here stay as defaults
# (and as the build-time fallback) so existing builds behave as before.
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_MARKETING_URL=$NEXT_PUBLIC_MARKETING_URL
ENV NEXT_PUBLIC_BRAND=$NEXT_PUBLIC_BRAND
ENV NEXT_PUBLIC_DESKTOP_RELEASES_REPO=$NEXT_PUBLIC_DESKTOP_RELEASES_REPO
# NEXT_PUBLIC_* is inlined into the client bundle at build time, so the realtime
# client flag must be baked here (Dokploy runtime env can't reach the client).
ENV NEXT_PUBLIC_REALTIME_ENABLED=$NEXT_PUBLIC_REALTIME_ENABLED
# Plausible-script (tom = ingen analyse). Bages ind ved build.
ENV NEXT_PUBLIC_UMAMI_COLLECT_URL=$NEXT_PUBLIC_UMAMI_COLLECT_URL
ENV NEXT_PUBLIC_UMAMI_SCRIPT_URL=$NEXT_PUBLIC_UMAMI_SCRIPT_URL
ENV NEXT_PUBLIC_UMAMI_WEBSITE_ID=$NEXT_PUBLIC_UMAMI_WEBSITE_ID
ENV NEXT_PUBLIC_PLAUSIBLE_SCRIPT_URL=$NEXT_PUBLIC_PLAUSIBLE_SCRIPT_URL
ENV BETTER_AUTH_SECRET=$BETTER_AUTH_SECRET
ENV DATABASE_URL=$DATABASE_URL

# Increase Node.js memory limit for build
ENV NODE_OPTIONS="--max-old-space-size=6144"

# Disable Sentry upload for faster/safer CI builds
ENV SENTRY_DISABLED=1

# Next.js enables Turbopack's filesystem cache for production builds.
# BuildKit keeps .next/cache on the local builder, outside the image layers
# and the registry cache. The warm CI builders retain it across jobs.
# Browser-Sentry (src/instrumentation-client.ts) læser NEXT_PUBLIC_SENTRY_DSN
# fra klientbundtet, så den bages ind her (build-arg). NEXT_PUBLIC_* inlines
# også i serverkoden, så en TOM værdi må ikke nå buildet: den ville overskrive
# serverens runtime-DSN fra Dokploy. Derfor unset ved tom værdi.
# NEXT_PUBLIC_SENTRY_BROWSER_ENABLED=false slår browser-Sentry fra.
RUN --mount=type=cache,target=/app/.next/cache \
    echo "Next build cache before build: $(du -sh .next/cache .next/cache/turbopack 2>/dev/null | tr "\n" " ")"; \
    if [ -z "$NEXT_PUBLIC_SENTRY_DSN" ]; then unset NEXT_PUBLIC_SENTRY_DSN; fi; \
    if [ -z "$NEXT_PUBLIC_SENTRY_BROWSER_ENABLED" ]; then unset NEXT_PUBLIC_SENTRY_BROWSER_ENABLED; fi; \
    CI_SKIP_TYPECHECK="$CI_SKIP_TYPECHECK" npm run build && \
    echo "Next build cache after build: $(du -sh .next/cache .next/cache/turbopack 2>/dev/null | tr "\n" " ")"

# File tracing puts public/ and content/ (identical copies) and most of drizzle/
# into the standalone output, about 70 MB. The runner copies all three itself,
# so the traced copies would only ship the same files twice, in the standalone
# layer that changes and is pushed on every deploy.
RUN rm -rf .next/standalone/public .next/standalone/content .next/standalone/drizzle

# Runtime layout for the runner (#1356):
# - The migration scripts bundled into plain JavaScript (Rolldown), so the
#   runner needs neither tsx nor the production node_modules.
# - drizzle/ without meta/*_snapshot.json (about 50 MB): only drizzle-kit
#   generate reads the snapshots; the migrator and the migration-drift cron
#   read the .sql files, bootstrap/ and meta/_journal.json.
# - standalone/.next split off, so the runner can copy it with --chown instead
#   of a chown -R layer that stored all of .next/server a second time.
# - *.nft.json removed (about 75 MB): output file tracing writes them for the
#   build; the server never reads them.
# - sharp's glibc binaries removed: the image is musl (alpine), and npm
#   installs both variants because the lockfile lists both as optional.
RUN node scripts/build-runtime-scripts.mjs build/runtime-scripts \
  && mkdir -p build/drizzle/meta \
  && cp drizzle/*.sql build/drizzle/ \
  && cp -r drizzle/bootstrap build/drizzle/ \
  && cp drizzle/meta/_journal.json build/drizzle/meta/ \
  && mv .next/standalone/.next build/standalone-next \
  && find build/standalone-next -name '*.nft.json' -delete \
  && rm -rf .next/standalone/node_modules/@img/sharp-linux-* \
    .next/standalone/node_modules/@img/sharp-libvips-linux-*

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Realtime timer sync (server flag). Paired with the build-time
# NEXT_PUBLIC_REALTIME_ENABLED client flag. Override REALTIME_ENABLED=false in
# the runtime env to disable without a rebuild.
ENV REALTIME_ENABLED=true

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy built application - handle both possible standalone structures
COPY --from=builder /app/public ./public
COPY --from=builder /app/LICENSE ./LICENSE
COPY --from=builder /app/licenses ./licenses

# Standalone output: server.js and the traced node_modules, then its .next
# owned by nextjs, because ISR writes revalidated pages into .next/server at
# runtime (TimeWren site, 8/11-26).
COPY --from=builder /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/build/standalone-next ./.next
COPY --from=builder /app/.next/static ./.next/static

# TimeWren-docs: llms.txt and the .md routes read content/docs at runtime.
COPY --from=builder /app/content ./content

# Migrations (.sql, bootstrap/ and the journal; see the builder step above)
COPY --from=builder /app/build/drizzle ./drizzle

# No production node_modules here (#1356): the standalone output above brings
# the traced packages the server needs, and the migration scripts run as
# self-contained bundles from the builder (scripts/runtime/, built by
# scripts/build-runtime-scripts.mjs). That keeps tsx, drizzle-kit and about
# 1.4 GB of packages out of the image.
COPY --from=builder /app/build/runtime-scripts ./scripts/runtime
# The one exception: Next bundles postgres into its server chunks, so it is not
# in the standalone node_modules, but the Helm chart's wait-for-database init
# container runs require('postgres') in this image. It has no dependencies.
COPY --from=deps /app/node_modules/postgres ./node_modules/postgres
COPY --from=builder /app/scripts/startup.sh /app/scripts/notify-migration-failure.mjs /app/scripts/cron.mjs /app/scripts/verify-runtime-instance.mjs ./scripts/
# scripts/cron.mjs reads its schedule from this file (as data).
COPY --from=builder /app/cron/entrypoint.sh ./cron/entrypoint.sh
RUN chmod +x ./scripts/startup.sh

# The image runs node only. npm, npx, corepack and yarn ship with the base
# image but are never used at runtime. Removing them in a later layer saves no
# bytes (the base layer still holds them), but takes their dependency trees out
# of the final filesystem that image scanners and docker exec see.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# .next/cache for image optimization, .next/server/route-cache for ISR. Only
# the new directories need a chown; .next/server is already nextjs's (above).
RUN mkdir -p .next/cache .next/server/route-cache \
  && chown nextjs:nodejs .next/cache .next/server/route-cache

# Lokalt fillager (STORAGE_DRIVER=local): mountpunktet skal ejes af nextjs, ellers
# opretter Docker et root-ejet volume og uploads fejler med EACCES.
RUN mkdir -p /app/data/storage && chown -R nextjs:nodejs /app/data

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Same version as the build stage, read by the server at runtime (see the
# APP_VERSION arg above). Last, so a new SHA does not invalidate any layer.
ARG APP_VERSION
ENV APP_VERSION=$APP_VERSION

# Start the application with startup script
CMD ["./scripts/startup.sh"]
