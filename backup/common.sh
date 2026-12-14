# Shared setup for the server-side backup scripts. Source it, do not run it.
#
# Reads backup.env (next to this file) and infra/.env, and sets:
#   MEMORIES_ROOT  INFRA_DIR  UPLOAD_DIR (absolute)  DATA_MOUNT
#   plus everything from both env files.
# Every path can be overridden from the environment for local tests.

# Variables set here are used by the scripts that source this file.
# shellcheck disable=SC2034

die() { echo "${0##*/}: $*" >&2; exit 1; }
log() { echo "[$(date '+%F %T')] $*"; }

BACKUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MEMORIES_ROOT="${MEMORIES_ROOT:-$(dirname "$BACKUP_DIR")}"
INFRA_DIR="${INFRA_DIR:-$MEMORIES_ROOT/infra}"
DATA_MOUNT="${DATA_MOUNT:-/srv/photos}"

load_env() {
  local file=$1
  [[ -f "$file" ]] || die "$file is missing"
  set -a
  # shellcheck disable=SC1090
  . "$file"
  set +a
}

load_env "${BACKUP_ENV:-$BACKUP_DIR/backup.env}"
load_env "$INFRA_DIR/.env"

: "${RESTIC_REPOSITORY:?set RESTIC_REPOSITORY in backup.env}"
: "${UPLOAD_LOCATION:?set UPLOAD_LOCATION in infra/.env}"
: "${DB_USERNAME:?}" "${DB_DATABASE_NAME:?}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE

# Compose resolves a relative UPLOAD_LOCATION against infra/, so do the same.
if [[ "$UPLOAD_LOCATION" = /* ]]; then
  UPLOAD_DIR="$UPLOAD_LOCATION"
else
  UPLOAD_DIR="$INFRA_DIR/${UPLOAD_LOCATION#./}"
fi
if [[ "${DUMP_DIR:=/srv/photos/db-dumps}" != /* ]]; then
  DUMP_DIR="$INFRA_DIR/${DUMP_DIR#./}"
fi

# Snapshots are tagged with a fixed host name, so a restore VM with a
# different hostname still finds them.
RESTIC_HOST=memories

require_data_mount() {
  mountpoint -q "$DATA_MOUNT" || [[ "${ALLOW_UNMOUNTED:-}" == "1" ]] \
    || die "$DATA_MOUNT is not mounted"
}

# ping <url> [suffix] [body]: healthchecks.io ping. Never fails the caller.
ping_hc() {
  local url=$1 suffix=${2:-} body=${3:-}
  [[ -n "$url" ]] || return 0
  curl -fsS -m 10 --retry 5 -o /dev/null --data-binary "$body" "$url$suffix" \
    || echo "warning: healthcheck ping to $url$suffix failed" >&2
}
