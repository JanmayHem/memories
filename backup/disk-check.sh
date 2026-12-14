#!/usr/bin/env bash
# Daily disk check: alert through healthchecks.io when a disk is too full.
# Runs as root from memories-disk-check.timer.
set -euo pipefail

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

limit=${DISK_ALERT_PERCENT:-80}
report=""
full=false
for mount in "$DATA_MOUNT" /; do
  pct=$(df --output=pcent "$mount" | tail -1 | tr -dc '0-9')
  report+="$mount: ${pct}% used"$'\n'
  if (( pct >= limit )); then
    full=true
    report+="  over the ${limit}% limit"$'\n'
  fi
done

echo -n "$report"
if $full; then
  ping_hc "${HC_DISK_URL:-}" "/fail" "$report"
  exit 1
fi
ping_hc "${HC_DISK_URL:-}" "" "$report"
