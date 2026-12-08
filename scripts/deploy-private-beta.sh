#!/usr/bin/env bash
set -euo pipefail
umask 022

target="${1:?Expected beta commit}"
archive="${2:?Expected beta archive}"
[[ "$target" =~ ^[a-f0-9]{40}$ && -f "$archive" ]]

root=/opt/studybridge-beta
current="$root/current"
service=studybridge-beta
config=/etc/studybridge-beta/config
domain=https://beta.studybridge.ink
test "$(systemctl show "$service" -p WorkingDirectory --value)" = "$current"
systemctl is-active --quiet "$service"
previous="$(readlink -f "$current")"
[[ "$previous" == "$root/"* ]]
port="$(sudo -n /usr/bin/node - "$config" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { parseEnv } = require("node:util");
const config = parseEnv(fs.readFileSync(process.argv[2], "utf8"));
const data = config.BETA_DATA_DIR;
const port = Number(config.PORT || 4361);
if (new URL(config.APP_BASE_URL).origin !== "https://beta.studybridge.ink" ||
    !path.isAbsolute(data || "") || !fs.statSync(path.join(data, "session.key")).isFile() ||
    !Number.isInteger(port) || port < 1 || port > 65535) process.exit(1);
console.log(port);
NODE
)"

staging="$(mktemp -d)"
release=""
link=""
activation=0
previous_directory=""
cleanup() {
  result=$?
  trap - EXIT
  if [[ "$result" != 0 && "$activation" == 1 ]]; then
    echo "Beta verification failed. Restoring the previous beta release." >&2
    if [[ -n "$previous_directory" ]]; then
      if [[ -L "$current" && "$(readlink "$current")" == "$release" ]]; then
        sudo -n unlink "$current"
      fi
      sudo -n mv -T "$previous_directory" "$current"
    else
      sudo -n ln -s "$previous" "$release.rollback"
      sudo -n mv -Tf "$release.rollback" "$current"
    fi
    sudo -n systemctl restart "$service"
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap cleanup EXIT

tar -xzf "$archive" -C "$staging"
(cd "$staging" && npm ci --omit=dev)
printf '%s\n' "$target" > "$staging/.release-commit"
sudo -n mkdir -p "$root/releases"
release="$(sudo -n mktemp -d "$root/releases/${target:0:12}.XXXXXXXX")"
sudo -n cp -a "$staging/." "$release/"
sudo -n chown -R root:root "$release"
sudo -n chmod 755 "$release"

link="$release.current"
sudo -n ln -s "$release" "$link"
if [[ ! -L "$current" ]]; then
  sudo -n mv -T "$current" "$release.previous"
  previous_directory="$release.previous"
fi
activation=1
sudo -n mv -Tf "$link" "$current"
sudo -n systemctl restart "$service"

# The private beta gates every API. Verify its sign-out route and expected denial.
curl -fsS --retry 12 --retry-connrefused --retry-delay 1 --max-time 10 \
  "http://127.0.0.1:$port/beta/signed-out" -o /dev/null
test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/api/health")" = 403
test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$domain/beta/signed-out")" = 200
pid="$(systemctl show "$service" -p MainPID --value)"
test "$(sudo -n readlink -f "/proc/$pid/cwd")" = "$release"
test "$(sudo -n cat "$current/.release-commit")" = "$target"
echo "Verified private beta deployment at $target"
