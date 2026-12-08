#!/usr/bin/env bash
# Logical backup of the PostgreSQL database (custom format, compressed).
#   DATABASE_URL=postgresql://... ./backup-db.sh [out-dir]
# Writes <out-dir>/uvs-<UTC timestamp>.dump plus a .sha256 file, and prunes dumps older than
# BACKUP_RETENTION_DAYS (default 14). Managed Postgres point-in-time recovery stays the primary
# safety net; these dumps are the portable, tested second copy (see infrastructure/README.md).
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
OUT_DIR="${1:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$OUT_DIR"

# pg_dump does not understand Prisma's ?schema= parameter.
URL="${DATABASE_URL%%\?*}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/uvs-$STAMP.dump"

pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$FILE.partial" "$URL"
mv "$FILE.partial" "$FILE"
(cd "$OUT_DIR" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256")

find "$OUT_DIR" -name 'uvs-*.dump*' -type f -mtime "+$RETENTION_DAYS" -print -delete

echo "$FILE"
