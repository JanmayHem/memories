#!/usr/bin/env bash
# Rebuild the whole platform on a fresh VM from the latest restic snapshot.
#
# Before: cloud-init has run, the data volume is mounted at /srv/photos and is
# empty, and root can reach the restic repository (runbook, "Restore").
#
#   sudo RESTIC_REPOSITORY=sftp:storagebox:memories-restic \
#        RESTIC_PASSWORD_FILE=/root/.config/memories/restic-password \
#        ./restore.sh [snapshot-id]
#
# It restores files to their original paths (originals, DB dumps,
# /opt/memories with infra/.env), loads the newest DB dump into a fresh
# Postgres, then starts the stack with deploy.sh.
set -euo pipefail

die() { echo "restore: $*" >&2; exit 1; }
log() { echo "[$(date '+%F %T')] $*"; }

SNAPSHOT=${1:-latest}
MEMORIES_ROOT="${MEMORIES_ROOT:-/opt/memories}"
INFRA_DIR="$MEMORIES_ROOT/infra"
DATA_MOUNT="${DATA_MOUNT:-/srv/photos}"
RESTIC_HOST=memories
started=$SECONDS

[[ $EUID -eq 0 ]] || die "run with sudo"
: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
for cmd in restic docker gunzip; do command -v "$cmd" >/dev/null || die "$cmd not found"; done
mountpoint -q "$DATA_MOUNT" || [[ "${ALLOW_UNMOUNTED:-}" == "1" ]] || die "$DATA_MOUNT is not mounted"

log "snapshot to restore:"
restic snapshots --host "$RESTIC_HOST" --compact "$([[ $SNAPSHOT == latest ]] && echo --latest=1 || echo "$SNAPSHOT")"

# 1. Files, to their original absolute paths.
log "restoring files (this takes a while for a large library)"
restic restore "$SNAPSHOT" --host "$RESTIC_HOST" --target /
chown -R memories:memories "$MEMORIES_ROOT" 2>/dev/null || true

[[ -f "$INFRA_DIR/.env" ]] || die "$INFRA_DIR/.env was not in the snapshot"
cd "$INFRA_DIR"
set -a
# shellcheck disable=SC1091
. ./.env
set +a
# shellcheck disable=SC1091
[[ -f "$MEMORIES_ROOT/backup/backup.env" ]] && . "$MEMORIES_ROOT/backup/backup.env"
DUMP_DIR="${DUMP_DIR:-/srv/photos/db-dumps}"
[[ "$DUMP_DIR" = /* ]] || DUMP_DIR="$INFRA_DIR/${DUMP_DIR#./}"

# Immich refuses to start when a storage folder lacks its .immich marker.
# encoded-video/ is not in the backup (thumbs/ is, since PR #2; older
# snapshots lack it), so create missing folders with a marker, as Immich's
# system-integrity docs say.
upload_dir="$UPLOAD_LOCATION"
[[ "$upload_dir" = /* ]] || upload_dir="$INFRA_DIR/${upload_dir#./}"
for sub in thumbs encoded-video; do
  mkdir -p "$upload_dir/$sub"
  [[ -e "$upload_dir/$sub/.immich" ]] || touch "$upload_dir/$sub/.immich"
done

dump=$(find "$DUMP_DIR" -maxdepth 1 -name 'immich-db-*.sql.gz' -printf '%T@ %p\n' 2>/dev/null \
  | sort -rn | head -1 | cut -d' ' -f2-)
[[ -n "$dump" ]] || die "no DB dump found in $DUMP_DIR"
log "database dump: $dump"

# 2. Fresh Postgres: Immich must never have started on this database.
db_dir="$DB_DATA_LOCATION"
[[ "$db_dir" = /* ]] || db_dir="$INFRA_DIR/${db_dir#./}"
if [[ -d "$db_dir" && -n "$(ls -A "$db_dir")" ]]; then
  die "$db_dir is not empty. The restore needs a fresh database; remove it first."
fi
mkdir -p "$db_dir"

./deploy.sh --check
docker compose pull --quiet
docker compose create
docker compose start database
log "waiting for Postgres"
for _ in $(seq 1 60); do
  docker exec immich_postgres pg_isready -U "$DB_USERNAME" >/dev/null 2>&1 && break
  sleep 2
done
docker exec immich_postgres pg_isready -U "$DB_USERNAME" >/dev/null || die "Postgres did not start"

# 3. Load the dump (Immich docs, "Restore via Command Line").
log "loading database dump"
gunzip --stdout "$dump" \
  | sed "s/SELECT pg_catalog.set_config('search_path', '', false);/SELECT pg_catalog.set_config('search_path', 'public, pg_catalog', true);/g" \
  | docker exec -i immich_postgres psql --quiet --dbname="$DB_DATABASE_NAME" --username="$DB_USERNAME" \
      --single-transaction --set ON_ERROR_STOP=on >/dev/null

# 4. Everything else.
log "starting the stack"
./deploy.sh

cat <<EOF

Restore finished in $(( (SECONDS - started) / 60 )) min. Write this time in docs/runbook.md.

Now:
  1. Point DNS for $DOMAIN and $PHOTOS_HOST to this VM, if its IP changed.
  2. Administration > Job Queues > Transcode Videos: select "All". Video
     copies are not in the backup, and "Missing" does not see that they are
     gone. If thumbnails are blank (a snapshot older than PR #2), also run
     Generate Thumbnails > "All".
  3. Sign in, open three random albums, and check that face names are there.
  4. Install the backup timers again: sudo $MEMORIES_ROOT/backup/install.sh
EOF
