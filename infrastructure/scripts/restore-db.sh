#!/usr/bin/env bash
# Restore a dump made by backup-db.sh into TARGET_DATABASE_URL.
#   TARGET_DATABASE_URL=postgresql://.../uvs_restore ./restore-db.sh backups/uvs-....dump
# Refuses to overwrite a database that already has tables unless FORCE=1, and verifies the checksum first.
set -euo pipefail

DUMP="${1:?usage: restore-db.sh <dump-file>}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is required}"
URL="${TARGET_DATABASE_URL%%\?*}"

if [ -f "$DUMP.sha256" ]; then
  (cd "$(dirname "$DUMP")" && sha256sum --check --quiet "$(basename "$DUMP").sha256")
else
  echo "warning: no checksum file next to $DUMP" >&2
fi

tables="$(psql "$URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")"
if [ "$tables" != "0" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "refusing: target has $tables tables (set FORCE=1 to replace them)" >&2
  exit 1
fi

pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error --single-transaction \
  --dbname="$URL" "$DUMP"
echo "restored $DUMP"
