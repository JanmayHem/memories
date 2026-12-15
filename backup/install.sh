#!/usr/bin/env bash
# Install or update the backup, disk-check and memory-sample systemd timers. Idempotent.
#
#   sudo /opt/memories/backup/install.sh                 install, fail if not configured
#   sudo /opt/memories/backup/install.sh --if-configured  skip quietly without backup.env
#                                                        (the deploy workflow uses this)
set -euo pipefail

cd "$(dirname "$0")"
die() { echo "install: $*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run with sudo"
if [[ ! -f backup.env ]]; then
  [[ "${1:-}" == "--if-configured" ]] && { echo "install: no backup.env yet, skipping"; exit 0; }
  die "backup.env is missing. Copy backup.env.example and fill it in (runbook, Phase 3)."
fi

chown root:root backup.env
chmod 600 backup.env
chmod 755 backup.sh disk-check.sh mem-sample.sh restore.sh

changed=false
for unit in systemd/*.service systemd/*.timer; do
  target=/etc/systemd/system/$(basename "$unit")
  if ! cmp -s "$unit" "$target"; then
    install -m 0644 "$unit" "$target"
    changed=true
  fi
done
$changed && systemctl daemon-reload
systemctl enable --now memories-backup.timer memories-disk-check.timer memories-mem-sample.timer >/dev/null
systemctl list-timers 'memories-*' --no-pager
