#!/usr/bin/env bash
# Proves a backup is usable (AC-14.3): dump SOURCE, restore into a throwaway database, then compare
# per-table row counts and the applied migrations. Exits non-zero on any mismatch.
#   DATABASE_URL=postgresql://user:pw@host:5432/universal_video ./test-restore.sh
# Run it on a schedule against a replica or a fresh snapshot, never as a superuser on production.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${DATABASE_URL%%\?*}"
BASE="${SRC%/*}"
SCRATCH="uvs_restore_check_$(date +%s)"
WORK="$(mktemp -d)"
cleanup() {
  psql "$BASE/postgres" -qc "drop database if exists \"$SCRATCH\"" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

counts() {
  psql "$1" -At <<'SQL'
select format('select %L || ''='' || count(*) from public.%I', table_name, table_name)
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'
order by table_name
\gexec
SQL
}

dump="$(DATABASE_URL="$SRC" "$HERE/backup-db.sh" "$WORK")"
psql "$BASE/postgres" -qc "create database \"$SCRATCH\"" >/dev/null
TARGET_DATABASE_URL="$BASE/$SCRATCH" "$HERE/restore-db.sh" "$dump" >/dev/null

counts "$SRC" > "$WORK/source.txt"
counts "$BASE/$SCRATCH" > "$WORK/restored.txt"

if ! diff -u "$WORK/source.txt" "$WORK/restored.txt"; then
  echo "FAIL: row counts differ after restore" >&2
  exit 1
fi

migrations="$(psql "$BASE/$SCRATCH" -Atc 'select count(*) from _prisma_migrations where finished_at is not null')"
tables="$(wc -l < "$WORK/source.txt" | tr -d ' ')"
rows="$(awk -F= '{s+=$2} END {print s}' "$WORK/source.txt")"
echo "OK: restored $tables tables, $rows rows, $migrations migrations from $(basename "$dump") ($(du -h "$dump" | cut -f1))"
