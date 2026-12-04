#!/usr/bin/env bash
# Writes a throwaway env file for smoke-testing the self-hosted stack on this machine:
# *.localhost hosts, Caddy's internal CA, random secrets. Never use it for a real deployment.
#   deploy/smoke/make-env.sh <out-file>
set -euo pipefail
out=${1:?usage: make-env.sh <out-file>}
rnd() { openssl rand -hex "$1"; }
umask 077
cat > "$out" <<ENV
APP_DOMAIN=avs.localhost
FILES_DOMAIN=files.avs.localhost
CADDY_TLS=internal
HTTP_PORT=${SMOKE_HTTP_PORT:-8080}
HTTPS_PORT=${SMOKE_HTTPS_PORT:-8443}
PUBLIC_PORT_SUFFIX=:${SMOKE_HTTPS_PORT:-8443}
POSTGRES_USER=avs
POSTGRES_PASSWORD=$(rnd 16)
POSTGRES_DB=universal_video
REDIS_PASSWORD=$(rnd 16)
MINIO_ROOT_USER=avs-storage
MINIO_ROOT_PASSWORD=$(rnd 16)
S3_BUCKET=universal-video-assets
JWT_ACCESS_SECRET=$(rnd 32)
JWT_REFRESH_SECRET=$(rnd 32)
ENCRYPTION_KEY=$(openssl rand -base64 32)
ADMIN_EMAIL=owner@example.test
ADMIN_PASSWORD=smoke-$(rnd 12)
SEED_ON_START=true
METRICS_TOKEN=$(rnd 16)
APP_ENV_FILE=$(cd "$(dirname "$out")" && pwd)/$(basename "$out")
ENV
echo "wrote $out"
