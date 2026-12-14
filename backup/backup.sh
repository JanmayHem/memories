#!/usr/bin/env bash
# Nightly backup: fresh DB dump, then restic to the Hetzner Storage Box.
#
# Runs as root from memories-backup.timer (03:00). Safe to run by hand:
#   sudo /opt/memories/backup/backup.sh
#
# What is saved:
#   UPLOAD_LOCATION/{upload,library,profile,backups}  originals + Immich dumps
#   UPLOAD_LOCATION/thumbs                            previews and face pictures
#   DUMP_DIR                                          our own fresh DB dump
#   /opt/memories                                     infra/.env, scripts
# Not saved: encoded-video/ (large; Immich makes it again from the originals).
# thumbs/ is only ~5% of the library, and without it a restore needs hours of
# "Generate Thumbnails > All": Immich's "Missing" option trusts the database,
# which still lists the old files (found in the restore drill).
set -euo pipefail

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

exec 9>"${LOCK_FILE:-/run/memories-backup.lock}"
flock -n 9 || die "another backup is running"

started=$SECONDS
logfile=$(mktemp)
exec > >(tee "$logfile") 2>&1

finish() {
  local rc=$?
  if [[ $rc -eq 0 ]]; then
    ping_hc "${HC_BACKUP_URL:-}" "" "$(tail -c 10000 "$logfile")"
  else
    log "backup FAILED (exit $rc)"
    ping_hc "${HC_BACKUP_URL:-}" "/fail" "$(tail -c 10000 "$logfile")"
  fi
  rm -f "$logfile"
}
trap finish EXIT

ping_hc "${HC_BACKUP_URL:-}" "/start"
require_data_mount
restic cat config >/dev/null 2>&1 \
  || die "restic repository $RESTIC_REPOSITORY is not reachable or not initialized (see runbook)"

# 1. Fresh DB dump. Immich also dumps at 02:00 into UPLOAD_LOCATION/backups;
#    this one is guaranteed to be from tonight and matches the restore steps.
log "dumping database"
mkdir -p "$DUMP_DIR"
dump="$DUMP_DIR/immich-db-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker exec immich_postgres pg_dump --clean --if-exists \
    --dbname="$DB_DATABASE_NAME" --username="$DB_USERNAME" \
  | gzip > "$dump.tmp"
mv "$dump.tmp" "$dump"
log "dump: $(du -h "$dump" | cut -f1)"
# Keep the newest KEEP_LOCAL_DUMPS dumps on disk.
find "$DUMP_DIR" -maxdepth 1 -name 'immich-db-*.sql.gz' -printf '%T@ %p\n' \
  | sort -rn | tail -n +"$(( ${KEEP_LOCAL_DUMPS:-3} + 1 ))" | cut -d' ' -f2- \
  | xargs -r rm -f --

# 2. Files to back up.
paths=("$DUMP_DIR" "$MEMORIES_ROOT")
for sub in upload library profile backups thumbs; do
  [[ -d "$UPLOAD_DIR/$sub" ]] && paths+=("$UPLOAD_DIR/$sub")
done

log "restic backup: ${paths[*]}"
restic backup --host "$RESTIC_HOST" --tag nightly --exclude-caches "${paths[@]}"

# 3. Retention: 7 daily, 4 weekly, 12 monthly. Prune and verify on Sundays.
log "restic forget"
forget_args=(--host "$RESTIC_HOST" --group-by host --keep-daily 7 --keep-weekly 4 --keep-monthly 12)
if [[ "$(date +%u)" == 7 || "${FORCE_PRUNE:-}" == 1 ]]; then
  restic forget "${forget_args[@]}" --prune
  log "restic check (5% of data)"
  restic check --read-data-subset=5%
else
  restic forget "${forget_args[@]}"
fi

restic snapshots --host "$RESTIC_HOST" --latest 1 --compact
log "backup OK in $(( (SECONDS - started) / 60 )) min"
