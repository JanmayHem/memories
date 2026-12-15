#!/usr/bin/env bash
# Every 5 minutes: write the memory use (percent) to a small log file.
# Runs as root from memories-mem-sample.timer. disk-check.sh reads the log.
#
# Why: Oracle can reclaim an Always Free VM that is "idle" for 7 days. On A1
# shapes, one condition is that the 95th percentile of memory use is below 20%.
# See docs/architecture.md, D15.
#
# Used memory = MemTotal - MemAvailable. This excludes the page cache, so it
# is the lower (safer) value. Oracle does not say how it measures memory.
set -euo pipefail

MEM_LOG="${MEM_LOG:-/var/lib/memories/mem-samples.log}"
MEMINFO="${MEMINFO:-/proc/meminfo}"
KEEP_SECONDS=$((8 * 24 * 3600))

read -r total avail < <(awk '
  /^MemTotal:/     { t = $2 }
  /^MemAvailable:/ { a = $2 }
  END { print t, a }' "$MEMINFO")
[[ -n "$total" && -n "$avail" && "$total" -gt 0 ]] || { echo "mem-sample: cannot read $MEMINFO" >&2; exit 1; }

now=${NOW:-$(date +%s)}
pct=$(( (total - avail) * 100 / total ))

mkdir -p "$(dirname "$MEM_LOG")"
touch "$MEM_LOG"
# Append, then keep only the last 8 days.
tmp="$MEM_LOG.tmp"
{ awk -v min=$((now - KEEP_SECONDS)) '$1 >= min' "$MEM_LOG"; echo "$now $pct"; } > "$tmp"
mv "$tmp" "$MEM_LOG"
