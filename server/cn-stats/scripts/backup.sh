#!/usr/bin/env bash
set -euo pipefail
umask 0077

DB="${DB_PATH:-/var/lib/hexbuddy-cn-stats/matches.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/hexbuddy-cn-stats}"
STATUS_FILE="${STATUS_FILE:-/var/lib/hexbuddy-cn-stats/backup-status.json}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y-%m-%d)"

log_msg() {
  local level="$1"
  shift
  if command -v logger >/dev/null 2>&1; then
    logger -t hexbuddy-backup -p "daemon.${level}" -- "$*" || true
  fi
  printf '[hexbuddy-backup] [%s] %s\n' "$level" "$*" >&2
}

if [[ ! -f "$DB" ]]; then
  log_msg warning "Database file not found at $DB; skipping backup."
  exit 0
fi

install -d -m 700 "$BACKUP_DIR"

TMP_DIR="$(mktemp -d "${BACKUP_DIR}/.tmp-backup-XXXXXX")"
cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

TMP_DB="${TMP_DIR}/matches-${STAMP}.db"
TMP_GZ="${TMP_DB}.gz"
FINAL_GZ="${BACKUP_DIR}/matches-${STAMP}.db.gz"
FINAL_SHA="${FINAL_GZ}.sha256"

# 1. WAL-safe online hot backup with busy timeout
sqlite3 -cmd ".timeout 15000" "$DB" ".backup '${TMP_DB}'"

# 2. Verify SQLite integrity before keeping the snapshot
CHECK_RESULT="$(sqlite3 "$TMP_DB" "PRAGMA quick_check;" | tr -d '\r')"
if [[ "$CHECK_RESULT" != "ok" ]]; then
  log_msg err "Backup integrity quick_check failed: ${CHECK_RESULT}"
  exit 1
fi

# 3. Compress snapshot and compute SHA-256 checksum
gzip -6 -c "$TMP_DB" > "$TMP_GZ"
SHA256="$(sha256sum "$TMP_GZ" | awk '{print $1}')"

# 4. Atomic install with strict 0600 permissions
chmod 600 "$TMP_GZ"
mv -f "$TMP_GZ" "$FINAL_GZ"
printf '%s  %s\n' "$SHA256" "$(basename "$FINAL_GZ")" > "${TMP_DIR}/checksum.sha256"
chmod 600 "${TMP_DIR}/checksum.sha256"
mv -f "${TMP_DIR}/checksum.sha256" "$FINAL_SHA"

# 5. Rolling retention cleanup (both new .db.gz/.sha256 and legacy uncompressed .db)
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'matches-*.db.gz' -o -name 'matches-*.db.gz.sha256' \) -mtime +"$((RETENTION_DAYS - 1))" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'matches-*.db' -mtime +6 -delete

FILE_BYTES="$(stat -c %s "$FINAL_GZ")"
RETAINED_COUNT="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'matches-*.db.gz' | wc -l | tr -d ' ')"

# 6. Write machine-readable backup status beside DB (readable by hexbuddy-stats)
TMP_STATUS="${TMP_DIR}/backup-status.json"
cat > "$TMP_STATUS" <<JSON
{
  "ok": true,
  "lastBackupAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "fileName": "$(basename "$FINAL_GZ")",
  "sizeBytes": ${FILE_BYTES},
  "sha256": "${SHA256}",
  "retentionDays": ${RETENTION_DAYS},
  "retainedCount": ${RETAINED_COUNT}
}
JSON
if id hexbuddy-stats >/dev/null 2>&1; then
  chown hexbuddy-stats:hexbuddy-stats "$TMP_STATUS"
  chmod 640 "$TMP_STATUS"
else
  chmod 600 "$TMP_STATUS"
fi
mv -f "$TMP_STATUS" "$STATUS_FILE"

log_msg info "Backup succeeded: file=$(basename "$FINAL_GZ") bytes=${FILE_BYTES} retained=${RETAINED_COUNT} sha256=${SHA256:0:12}"
