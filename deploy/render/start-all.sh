#!/usr/bin/env bash
# Runs migrations + seed, then the API and the four workers in one container (free plan).
set -euo pipefail
cd /repo/packages/database
./node_modules/.bin/prisma migrate deploy
node dist/seed.js
# Small heaps: everything shares one 512 MB instance.
export CONTENT_WORKER_CONCURRENCY=${CONTENT_WORKER_CONCURRENCY:-1}
export VERIFICATION_WORKER_CONCURRENCY=${VERIFICATION_WORKER_CONCURRENCY:-1}
export PUBLISH_WORKER_CONCURRENCY=${PUBLISH_WORKER_CONCURRENCY:-1}
for w in content-worker verification-worker video-worker publishing-worker; do
  (cd /srv/$w && exec node --max-old-space-size=64 dist/main.js) &
done
(cd /srv/api && exec node --max-old-space-size=128 dist/main.js) &
wait -n
echo "a process exited; stopping so Render restarts the service" >&2
exit 1
