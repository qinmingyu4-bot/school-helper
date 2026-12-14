#!/usr/bin/env bash
# Run before activation, while the previous program is serving. This script
# never stops a service or writes to a live database or its existing backups.
set -euo pipefail
umask 077
previous="${1:?Expected active beta commit}"
[[ "$previous" =~ ^[a-f0-9]{40}$ ]]
service=studybridge-beta
current=/opt/studybridge-beta/current
check_live() {
  systemctl is-active --quiet "$service"
  test "$(systemctl show "$service" -p WorkingDirectory --value)" = "$current"
  test "$(sudo -n cat "$current/.release-commit")" = "$previous"
  test "$(sudo -n readlink -f "/proc/$(systemctl show "$service" -p MainPID --value)/cwd")" = "$(readlink -f "$current")"
}
check_live
batch=$(sudo -n mktemp -d /var/lib/sb-beta-checkpoint.XXXXXXXXXXXX)
[[ "$batch" =~ ^/var/lib/sb-beta-checkpoint\.[A-Za-z0-9]{12}$ ]]
seal() {
  # Seal only the outer directory. Never recursively follow user data.
  sudo -n chown root:root "$batch"
  sudo -n chmod 0700 "$batch"
}
trap seal EXIT
echo "beta-batch-${batch##*.}"
sudo -n chown studybridge-beta:studybridge-beta "$batch"
sudo -n -u studybridge-beta /usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C.UTF-8 \
  /usr/bin/timeout -k 10s 480s /usr/bin/nice -n 15 /usr/bin/ionice -c 3 \
  /usr/bin/node --max-old-space-size=512 scripts/beta-checkpoint.js save "$batch" "$previous"
seal
trap - EXIT
sudo -n test -f "$batch/receipt.json"
sudo -n test ! -e "$batch/drill"
check_live
echo beta-backup-verified-and-sealed
