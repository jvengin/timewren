The runner image no longer ships the production `node_modules`, and it runs on Node.js 26 (#1356). The self-host image that TimeWren users pull went from 2.0 GB to 398 MB uncompressed, and from 516 MB to about 131 MB to download.

Measured on agent-worker on 2026-11-28/29, branch `perf/1356-slim-runtime-image-r2` on base `baa39beee`. "Before" is the published `ghcr.io/timewren/timewren:latest` (v0.37.5, revision `fca17924`, `BUILD_PROFILE=selfhost`, Node 22.23.5), pulled from the registry. A local before-build of the same commit did not finish within the job's time limit, so the published image stands in for it; it is built from the same Dockerfile apart from this change. "After" was built locally with `BUILD_PROFILE=selfhost CI_SKIP_TYPECHECK=true`, Node 26.13.1. The worker was shared with other build jobs (load average 24 to 45), so the timings are noisy.

| Measurement (linux/amd64)                     |   Before |    After |
| --------------------------------------------- | -------: | -------: |
| Image, uncompressed (`docker image inspect`)  | 1,998 MB |   398 MB |
| Download, registry layers (gzip)              |   516 MB |        – |
| Download, each layer `gzip -6` on its own      |   515 MB |   131 MB |
| Download, `docker save \| gzip -6`            |   513 MB |   130 MB |
| `/app/node_modules`                           |   1.4 GB |    62 MB |
| Cold start to `/api/health` 200, empty DB     | 12.2 / 18.9 s (one run no answer in 175 s) | 10.1 / 14.4 / 15.1 s |
| Cold start to `/api/health` 200, migrated DB  | 10.5 / 17.2 / 19.3 s | 7.7 / 14.2 / 16.5 s |
| Migration script alone, empty DB (host)       | 6.9 s wall, 2.0 s CPU (tsx) | 5.2 s wall, 0.6 s CPU (bundle) |
| `scripts/verify-runtime-instance.mjs` in image | 30 ok | 30 ok |

A registry stores and serves every layer compressed on its own, so the download is the sum of the compressed layers, not one gzip stream over the whole archive. The after image has not been pushed yet, so its 131 MB is an estimate: each layer from `docker save` compressed separately with gzip level 6. The same method gives 515 MB for the published before image, against 516 MB in its registry manifest. The single-stream `docker save | gzip` row is kept for comparison. The exact figure is the layer sum in the manifest once CI publishes the image. The full profile (TimeTrack Cloud, with marketing pages) is 522 MB after the change; its runtime-instance check ran in the image without failures.

## What changed in the image

| Item | Size | Change |
| --- | ---: | --- |
| `deps-prod` copy (`npm ci --omit=dev`) | about 1.4 GB | removed; the Next.js standalone output brings its traced packages |
| `chown -R .next/server` layer | 210 MB | removed; `.next` is copied with `--chown`, so it is no longer stored twice |
| `*.nft.json` trace files | 78 MB | removed; only the build reads them |
| `drizzle/meta/*_snapshot.json` | 52 MB | removed; only `drizzle-kit generate` reads them |
| `src/lib`, `tsconfig.json`, `drizzle.config.ts` | 9 MB | removed; the migration script is bundled |
| sharp's glibc binaries | 18 MB | removed; the image is musl |
| `postgres` package | 0.3 MB | added back on its own: the Helm chart's init container runs `require('postgres')` |

`scripts/build-runtime-scripts.mjs` bundles `scripts/migrate-safe.ts` and `scripts/migrate.ts` with Rolldown into `scripts/runtime/*.mjs`. The bundles import only Node built-ins; the dynamic imports (report seed, demo seed, `set-org-plan`) stay separate chunks, because the seed CLIs and `set-org-plan.ts` start their own CLI when `import.meta.url` equals `process.argv[1]`. `scripts/build-runtime-scripts.test.ts` checks both. `scripts/cron.mjs` already was plain JavaScript with only `node:` imports and needs no bundle.

## Checks

- Migrations from the bundle on an empty and on an already migrated PostgreSQL 18 database, on the host and in the image: 157 migrations, and a `pg_dump --schema-only` of a bundle-migrated and a tsx-migrated database is identical. `SEED_DEMO_ORGS=true` and `UNBLOCK_PLAN_EMAIL` run their chunks once.
- A database created by the published image starts with the new image: "Database is up to date", healthy.
- Cron from the image, through the app from the image, on both database states (`scripts/verify-image-cron.sh`, 2026-11-29). A second container from the image, set up like the compose `cron` service, calls each of the 48 jobs in `scripts/cron.mjs` once and then runs `node scripts/cron.mjs --once`:
  - Fresh database: the new image migrates an empty PostgreSQL 18 database (157 migrations). All 48 jobs answer 200. `cron_job_logs` has 50 `success` rows (32 items processed) and no `error` row.
  - Existing database: the published v0.37.5 image creates and migrates the database. The new image then starts on it ("Database is up to date") and adds the demo seed (1 organisation, 6 projects, 3,585 time entries), so the jobs have rows to work on. All 48 jobs answer 200. `cron_job_logs` has 48 `success` rows (102 items processed) and no `error` row. The published TimeWren image has no demo seed of its own, so the new image adds the data.
  - Every job has at least one non-error row in `cron_job_logs`, so each one reached the database. Jobs that need an outside service (mail, calendar, accounting, AI) have nothing configured here and run their empty path.
- Under heavy load on the shared worker (load average 50 to 60), the startup migration stalled for more than four minutes in some runs, at 0 % CPU and with PostgreSQL waiting for the client. The published image's `tsx` migration and the new bundle stalled in the same way, so this change did not introduce it. At load 5 to 14, eight of ten starts were healthy within 35 s and the other two after 147 and 170 s. It is worth an issue of its own, together with a timeout for the startup migration.
- In the image: `sharp` resizes PNG to WebP on musl (libvips 8.18.7), and `imapflow`, `pino`, `thread-stream`, `takumi-pdf`, `@takumi-rs/helpers` and `@apple/app-store-server-library` import the way the server imports them. `require('postgres')` works for the Helm init container. Node 26 has `Temporal`.
- The image has no `npm`, `npx`, `yarn` or `corepack`. Compose files, the Helm chart, the Coolify, Dokploy, Railway and Render templates and their commands are unchanged.

## Reproduce

```sh
docker build -t tt:after --build-arg BUILD_PROFILE=selfhost --build-arg CI_SKIP_TYPECHECK=true \
  --build-arg BETTER_AUTH_SECRET=build-placeholder \
  --build-arg DATABASE_URL=postgresql://placeholder:placeholder@localhost/placeholder .
docker image inspect tt:after --format '{{.Size}}'
docker save tt:after | gzip -6 | wc -c
# per-layer estimate of the pull size: gzip every layer tar from docker save on its own
# (a new empty directory every time, and only after a successful export)
save=$(mktemp -d) && docker save tt:after | tar -x -C "$save" && node -e 'const fs=require("fs"),p=require("path"),z=require("zlib");const d=process.argv[1];const m=JSON.parse(fs.readFileSync(p.join(d,"manifest.json")))[0];console.log(m.Layers.reduce((a,l)=>a+z.gzipSync(fs.readFileSync(p.join(d,l)),{level:6}).length,0))' "$save"; rm -rf "$save"
docker run --rm --user nextjs -e BUILD_PROFILE=selfhost --entrypoint node tt:after \
  scripts/verify-runtime-instance.mjs /app
# every cron job, on a fresh and on an existing database (Docker, no host ports;
# SCENARIOS=fresh or SCENARIOS=existing runs one of them)
scripts/verify-image-cron.sh tt:after ghcr.io/timewren/timewren:latest
```

## Next steps

- A distroless or hardened Node base would drop the remaining shell and apk (about 10 MB) and most of the base image's CVE surface. `startup.sh` and `cron/entrypoint.sh` are shell scripts and the compose health checks already use `node -e`, so this needs `startup.sh` ported to Node first.
- `@types/node` stays on 22 for now; 26.x releases were under three days old when this was built.
