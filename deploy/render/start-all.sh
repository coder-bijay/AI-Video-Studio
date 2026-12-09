#!/usr/bin/env bash
# Free plan: migrations, first login (only if missing), then the API and the four workers in
# one container. Render restarts the container if any process exits.
set -euo pipefail

# The app's tables live in their own schema (default `uvs`) so they never collide with other
# tables in the same database, e.g. from an earlier version of the app.
if [[ "$DATABASE_URL" != *"schema="* ]]; then
  sep='?'; [[ "$DATABASE_URL" == *"?"* ]] && sep='&'
  export DATABASE_URL="${DATABASE_URL}${sep}schema=${DB_SCHEMA:-uvs}"
fi

(cd ${APP_ROOT:-/srv}/packages/database && ./node_modules/.bin/prisma migrate deploy)

if [[ -n "${ADMIN_EMAIL:-}" && -n "${ADMIN_PASSWORD:-}" ]]; then
  (cd ${APP_ROOT:-/srv}/api && UVS_PASSWORD="$ADMIN_PASSWORD" node dist/cli/create-user.js \
    --email "$ADMIN_EMAIL" --if-missing)
fi

# One small instance: one job at a time per worker, small heaps.
export CONTENT_WORKER_CONCURRENCY=${CONTENT_WORKER_CONCURRENCY:-1}
export VERIFICATION_WORKER_CONCURRENCY=${VERIFICATION_WORKER_CONCURRENCY:-1}
export VIDEO_WORKER_CONCURRENCY=${VIDEO_WORKER_CONCURRENCY:-1}
export PUBLISH_WORKER_CONCURRENCY=${PUBLISH_WORKER_CONCURRENCY:-1}

# The four workers share one Node.js process and the API runs in another: about 380 MB at rest
# on the free plan's 512 MB.
pids=()
(cd ${APP_ROOT:-/srv} && exec node --max-old-space-size=128 --max-semi-space-size=2 workers.mjs) &
pids+=($!)
(cd ${APP_ROOT:-/srv}/api && exec node --max-old-space-size=144 --max-semi-space-size=2 dist/main.js) &
pids+=($!)

trap 'kill -TERM "${pids[@]}" 2>/dev/null; wait' TERM INT
wait -n
echo "a process exited; stopping so Render restarts the service" >&2
kill -TERM "${pids[@]}" 2>/dev/null || true
exit 1
