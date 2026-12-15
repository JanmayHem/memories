#!/usr/bin/env bash
# Daily disk and memory check: alert through healthchecks.io when a disk is
# too full, or when memory use is so low that Oracle can call the VM idle (D15).
# Runs as root from memories-disk-check.timer.
set -euo pipefail

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

limit=${DISK_ALERT_PERCENT:-80}
report=""
failed=false
for mount in "$DATA_MOUNT" /; do
  pct=$(df --output=pcent "$mount" | tail -1 | tr -dc '0-9')
  report+="$mount: ${pct}% used"$'\n'
  if (( pct >= limit )); then
    failed=true
    report+="  over the ${limit}% limit"$'\n'
  fi
done

# Memory: 95th percentile of the samples from mem-sample.sh in the last 7 days.
# Oracle's idle limit is 20%. The alert is a little higher, and our value
# excludes the page cache, so Oracle's value is probably higher than ours.
mem_limit=${MEM_ALERT_PERCENT:-22}
mem_log=${MEM_LOG:-/var/lib/memories/mem-samples.log}
min_samples=${MEM_MIN_SAMPLES:-200}   # about 17 hours at one sample each 5 minutes
now=${NOW:-$(date +%s)}
if [[ -s "$mem_log" ]]; then
  read -r count p95 < <(awk -v min=$((now - 7 * 24 * 3600)) '$1 >= min { print $2 }' "$mem_log" \
    | sort -n | awk '{ v[NR] = $1 } END {
        if (NR == 0) { print 0, 0; exit }
        i = int(NR * 0.95); if (i < NR * 0.95) i++   # nearest rank
        print NR, v[i] }')
else
  count=0 p95=0
fi
if (( count < min_samples )); then
  report+="memory: not enough samples yet ($count of $min_samples)"$'\n'
else
  report+="memory: 95th percentile ${p95}% used, 7 days, $count samples"$'\n'
  if (( p95 < mem_limit )); then
    failed=true
    report+="  under the ${mem_limit}% limit: Oracle can call this VM idle (runbook: Oracle idle warning)"$'\n'
  fi
fi

echo -n "$report"
if $failed; then
  ping_hc "${HC_DISK_URL:-}" "/fail" "$report"
  exit 1
fi
ping_hc "${HC_DISK_URL:-}" "" "$report"
