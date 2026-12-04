#!/usr/bin/env bash
# Builds the production images, starts deploy/compose.prod.yml with throwaway secrets, runs
# verify.sh, then removes the stack and its volumes. Used by CI and runnable locally:
#   pnpm selfhost:smoke                  (KEEP=1 leaves the stack running for a look around)
# Ports 8080/8443 by default (SMOKE_HTTP_PORT / SMOKE_HTTPS_PORT).
set -euo pipefail
cd "$(dirname "$0")/../.."
# Own project name: `down -v` below must never touch a real avs-prod deployment's volumes.
export COMPOSE_PROJECT_NAME=avs-smoke
if [ -n "$(docker compose -p avs-smoke ps -aq 2>/dev/null)" ]; then
  echo "An avs-smoke stack is already running (KEEP=1?). Remove it first: docker compose -p avs-smoke down -v" >&2
  exit 2
fi
work=$(mktemp -d)
env_file=$work/env.smoke
bash deploy/smoke/make-env.sh "$env_file" >/dev/null
DC=(docker compose -f deploy/compose.prod.yml --env-file "$env_file")

cleanup() {
  code=$?
  if [ "$code" -ne 0 ]; then
    echo "== logs (failure)"
    "${DC[@]}" ps -a || true
    "${DC[@]}" logs --no-color --tail 80 || true
  fi
  if [ "${KEEP:-}" = 1 ]; then
    echo "Stack left running. Env file: $env_file  Stop: docker compose -f deploy/compose.prod.yml --env-file $env_file down -v"
  else
    "${DC[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
  exit "$code"
}
trap cleanup EXIT

[ "${SKIP_BUILD:-}" = 1 ] || "${DC[@]}" build
# --wait: returns once every service with a healthcheck is healthy (fails if one becomes unhealthy).
"${DC[@]}" up -d --wait --wait-timeout 300
bash deploy/smoke/verify.sh "$env_file"
