#!/usr/bin/env bash
# Weekly: copy the Hetzner restic snapshots to the external HDD at home.
#
# Runs on your laptop (macOS or Linux) with the HDD plugged in. The home copy
# depends only on Hetzner, not on the Oracle VM being up.
#
#   ./backup/copy-to-home.sh --init   first time only: create the HDD repository
#   ./backup/copy-to-home.sh          every week
#
# Needs: restic (brew install restic), an ssh alias "storagebox" in
# ~/.ssh/config for the Hetzner box, and the restic password in the macOS
# keychain:  security add-generic-password -s memories-restic -a memories -w
# Both repositories use the same password.
set -euo pipefail

HDD_REPO="${HDD_REPO:-/Volumes/MemoriesBackup/memories-restic}"
FROM_REPO="${FROM_REPO:-sftp:storagebox:memories-restic}"
HC_HOME_URL="${HC_HOME_URL:-}"   # healthchecks.io check, period 7 days

die() { echo "copy-to-home: $*" >&2; exit 1; }

if [[ -z "${RESTIC_PASSWORD_COMMAND:-}${RESTIC_PASSWORD_FILE:-}${RESTIC_PASSWORD:-}" ]]; then
  export RESTIC_PASSWORD_COMMAND="security find-generic-password -s memories-restic -w"
fi
# The source repository uses the same password. Export only what is set:
# restic rejects an empty password file name.
if [[ -n "${RESTIC_PASSWORD_COMMAND:-}" ]]; then
  export RESTIC_FROM_PASSWORD_COMMAND="${RESTIC_FROM_PASSWORD_COMMAND:-$RESTIC_PASSWORD_COMMAND}"
elif [[ -n "${RESTIC_PASSWORD_FILE:-}" ]]; then
  export RESTIC_FROM_PASSWORD_FILE="${RESTIC_FROM_PASSWORD_FILE:-$RESTIC_PASSWORD_FILE}"
else
  export RESTIC_FROM_PASSWORD="${RESTIC_FROM_PASSWORD:-$RESTIC_PASSWORD}"
fi
export RESTIC_REPOSITORY="$HDD_REPO"

command -v restic >/dev/null || die "restic not found (brew install restic)"
[[ -d "$(dirname "$HDD_REPO")" ]] || die "$(dirname "$HDD_REPO") not found. Is the HDD plugged in?"

if [[ "${1:-}" == "--init" ]]; then
  # Same chunker parameters as the source, so copies deduplicate well.
  restic init --from-repo "$FROM_REPO" --copy-chunker-params
  exit 0
fi
restic cat config >/dev/null 2>&1 || die "no repository at $HDD_REPO. Run with --init first."

restic copy --from-repo "$FROM_REPO"
restic forget --host memories --group-by host --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune
restic check --read-data-subset=5%
restic snapshots --host memories --latest 1 --compact

if [[ -n "$HC_HOME_URL" ]]; then
  curl -fsS -m 10 --retry 5 -o /dev/null "$HC_HOME_URL" || echo "warning: healthcheck ping failed" >&2
fi
echo "Home copy OK. You can unplug the HDD."
