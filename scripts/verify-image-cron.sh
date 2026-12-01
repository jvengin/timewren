#!/usr/bin/env bash
# Runs every cron job from the runtime image against the app from the same
# image, on a fresh database and on one created by an earlier image (#1356).
#
#   scripts/verify-image-cron.sh <image> [existing-db-image]
#
# existing-db-image defaults to ghcr.io/timewren/timewren:latest (the published
# image before the change). For each database state the script starts
# PostgreSQL 18 and the app with MIGRATE_ON_START=1, waits for /api/health,
# then, in a second container from the image (the compose `cron` service),
# calls every job from scripts/cron.mjs once and runs `cron.mjs --once`.
# It fails unless every call returns 2xx and every job wrote a non-error row
# to cron_job_logs. Binds no host ports; removes its containers on exit.
# SCENARIOS="fresh" or SCENARIOS="existing" runs one database state only.
set -euo pipefail

IMAGE=${1:?usage: verify-image-cron.sh <image> [existing-db-image]}
OLD_IMAGE=${2:-ghcr.io/timewren/timewren:latest}
SCENARIOS=${SCENARIOS:-fresh existing}
RUN_ID=verify-cron-$$
NET=$RUN_ID
SECRET=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
AUTH_SECRET=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
ENC_KEY=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')

cleanup() {
  docker rm -f "$RUN_ID-db" "$RUN_ID-app" >/dev/null 2>&1 || true
  docker volume rm "$RUN_ID-db" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap "exit 143" TERM INT

psql_db() {
  docker exec "$RUN_ID-db" psql -U timetrack -d timetrack -v ON_ERROR_STOP=1 -At "$@"
}

start_db() {
  docker rm -f "$RUN_ID-db" >/dev/null 2>&1 || true
  docker volume rm "$RUN_ID-db" >/dev/null 2>&1 || true
  docker run -d --name "$RUN_ID-db" --network "$NET" --network-alias db \
    -e POSTGRES_DB=timetrack -e POSTGRES_USER=timetrack -e POSTGRES_PASSWORD=verify \
    -v "$RUN_ID-db:/var/lib/postgresql" postgres:18-alpine >/dev/null
  for _ in $(seq 60); do
    # Over TCP: the image's init phase runs a temporary server on the unix
    # socket only, which pg_isready without -h would already report as ready.
    docker exec "$RUN_ID-db" pg_isready -h 127.0.0.1 -U timetrack -d timetrack -q && return 0
    sleep 1
  done
  echo "PostgreSQL did not start" >&2
  return 1
}

# start_app <image> [docker run args]: app with migrations on start, waits for
# /api/health 200.
start_app() {
  local image=$1
  shift
  docker rm -f "$RUN_ID-app" >/dev/null 2>&1 || true
  docker run -d --name "$RUN_ID-app" --network "$NET" --network-alias app "$@" \
    -e DATABASE_URL=postgresql://timetrack:verify@db:5432/timetrack \
    -e BETTER_AUTH_SECRET="$AUTH_SECRET" -e ENCRYPTION_KEY="$ENC_KEY" \
    -e CRON_SECRET="$SECRET" -e NEXT_PUBLIC_APP_URL=http://localhost:3000 \
    -e NEXT_PUBLIC_BRAND=timewren -e MIGRATE_ON_START=1 \
    -e STORAGE_DRIVER=local -e STORAGE_LOCAL_PATH=/app/data/storage \
    -e TZ=Europe/Copenhagen "$image" >/dev/null
  local start=$SECONDS next=30
  while [ $((SECONDS - start)) -lt "${HEALTH_TIMEOUT:-600}" ]; do
    if [ $((SECONDS - start)) -ge "$next" ]; then
      echo "  waiting $((SECONDS - start)) s: $(docker inspect -f '{{.State.Status}}' "$RUN_ID-app") / $(docker logs --tail 1 "$RUN_ID-app" 2>&1 | cut -c1-100)"
      next=$((next + 30))
    fi
    # The probe has its own timeouts: a fetch started while the server is
    # still booting can otherwise hang for good.
    if timeout 20 docker exec "$RUN_ID-app" node -e "fetch('http://127.0.0.1:3000/api/health',{signal:AbortSignal.timeout(10000)}).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))" 2>/dev/null; then
      echo "  healthy after $((SECONDS - start)) s ($image)"
      return 0
    fi
    sleep 1
  done
  docker logs --tail 40 "$RUN_ID-app" >&2
  echo "app did not become healthy" >&2
  return 1
}

# Calls every job once, a few at a time (the cron service also runs the jobs
# that are due in the same minute concurrently), with the request settings of
# scripts/cron.mjs.
run_all_jobs() {
  docker run --rm --network "$NET" -e APP_URL=http://app:3000 -e CRON_SECRET="$SECRET" \
    -e TZ=Europe/Copenhagen --entrypoint node "$IMAGE" --input-type=module -e '
      const { jobs } = await import("/app/scripts/cron.mjs");
      const results = new Array(jobs.length);
      let next = 0;
      async function worker() {
        while (next < jobs.length) {
          const i = next++;
          const started = Date.now();
          let status;
          try {
            const r = await fetch(new URL(`/api/cron/${jobs[i].endpoint}`, process.env.APP_URL), {
              headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
              signal: AbortSignal.timeout(300_000),
              redirect: "error",
            });
            await r.body?.cancel();
            status = r.status;
          } catch (error) {
            status = error.name;
          }
          results[i] = status >= 200 && status < 300;
          const seconds = ((Date.now() - started) / 1000).toFixed(1);
          console.log(`  ${String(status).padEnd(13)} ${seconds.padStart(6)} s  ${jobs[i].endpoint}`);
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker));
      const failed = results.filter((ok) => !ok).length;
      console.log(`  ${jobs.length} jobs, ${failed} without 2xx`);
      process.exitCode = failed ? 1 : 0;
    '
  # The cron service entry point itself: whatever is due this minute.
  docker run --rm --network "$NET" -e APP_URL=http://app:3000 -e CRON_SECRET="$SECRET" \
    -e TZ=Europe/Copenhagen "$IMAGE" node scripts/cron.mjs --once
  echo "  cron.mjs --once: ok"
}

check_logs() {
  local jobs missing errors
  jobs=$(docker run --rm --entrypoint node "$IMAGE" --input-type=module \
    -e 'const { jobs } = await import("/app/scripts/cron.mjs"); console.log(jobs.map((j) => j.endpoint).join("\n"))')
  missing=0
  while read -r job; do
    if [ "$(psql_db -c "select count(*) from cron_job_logs where job_name = '$job' and status <> 'error'")" = 0 ]; then
      echo "  no successful cron_job_logs row: $job" >&2
      missing=$((missing + 1))
    fi
  done <<<"$jobs"
  errors=$(psql_db -c "select count(*) from cron_job_logs where status = 'error'")
  psql_db -c "select status, count(*), sum(items_processed) from cron_job_logs group by status order by status" | sed 's/^/  cron_job_logs status|rows|items_processed: /'
  [ "$missing" = 0 ] && [ "$errors" = 0 ]
}

docker network create "$NET" >/dev/null

case " $SCENARIOS " in *" fresh "*)
  echo "== fresh database, $IMAGE"
  start_db
  start_app "$IMAGE"
  psql_db -c "select count(*) from drizzle.__drizzle_migrations" | sed 's/^/  migrations applied: /'
  run_all_jobs
  check_logs
  ;;
esac

case " $SCENARIOS " in *" existing "*)
  echo "== existing database created by $OLD_IMAGE, then $IMAGE"
  start_db
  start_app "$OLD_IMAGE"
  psql_db -c "select count(*) from drizzle.__drizzle_migrations" | sed 's/^/  migrations applied by old image: /'
  # The demo seed (a bundled chunk) puts organisations, projects and time
  # entries in the database, so the jobs have rows to work on. The published
  # TimeWren image has no demo seed, so the new image adds it.
  start_app "$IMAGE" -e SEED_DEMO_ORGS=true
  docker logs "$RUN_ID-app" 2>&1 | grep -E "up to date|migrations completed|Migration exited|seed-demo-orgs" | sed 's/^/  /' || true
  psql_db -c "select count(*) from drizzle.__drizzle_migrations" | sed 's/^/  migrations applied: /'
  psql_db -c "select (select count(*) from organizations) || ' organisations, ' || (select count(*) from projects) || ' projects, ' || (select count(*) from time_entries) || ' time entries'" | sed 's/^/  data: /'
  run_all_jobs
  check_logs
  ;;
esac

echo "OK: every cron job ran from $IMAGE (scenarios: $SCENARIOS)"
