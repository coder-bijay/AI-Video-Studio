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
# Heap per process (MB), overridable from the Render dashboard. The total stays as before: the fact
# check gets a little more (long scripts have many facts), publishing a little less.
heap() { case "$1" in
  content-worker) echo "${CONTENT_WORKER_HEAP_MB:-64}" ;;
  verification-worker) echo "${VERIFICATION_WORKER_HEAP_MB:-80}" ;;
  video-worker) echo "${VIDEO_WORKER_HEAP_MB:-64}" ;;
  publishing-worker) echo "${PUBLISH_WORKER_HEAP_MB:-48}" ;;
esac; }
for w in content-worker verification-worker video-worker publishing-worker; do
  (cd /srv/$w && exec node --max-old-space-size="$(heap $w)" dist/main.js) &
done
(cd /srv/api && exec node --max-old-space-size="${API_HEAP_MB:-128}" dist/main.js) &
wait -n
echo "a process exited; stopping so Render restarts the service" >&2
exit 1
