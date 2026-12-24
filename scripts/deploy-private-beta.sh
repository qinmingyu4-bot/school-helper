#!/usr/bin/env bash
set -euo pipefail
umask 022

target="${1:?Expected beta commit}"
archive="${2:?Expected beta archive}"
[[ "$target" =~ ^[a-f0-9]{40}$ && -f "$archive" ]]

wechat_file="${3:-}"
if [[ -n "$wechat_file" ]]; then
  [[ "$wechat_file" =~ ^/tmp/studybridge-beta-wx\.[[:alnum:]]{8}$ && -f "$wechat_file" && ! -L "$wechat_file" ]]
fi

root=/opt/studybridge-beta
current="$root/current"
service=studybridge-beta
config=/etc/studybridge-beta/config
domain=https://beta.studybridge.ink
test "$(systemctl show "$service" -p WorkingDirectory --value)" = "$current"
systemctl is-active --quiet "$service"
# The generic archive cannot supply a release-bound preload or rebind its
# private control directory. Reject that deployment before any live mutation.
launch="$(systemctl show "$service" -p ExecStart --value)"
writable="$(systemctl show "$service" -p ReadWritePaths --value)"
if [[ "$launch" == *"--require=$root/runtime/"* || "$writable" == *"$current/.private-beta-control"* ]]; then
  echo "This beta uses a release-specific startup policy. Use the matching beta release procedure." >&2
  exit 1
fi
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

# Report only fixed diagnostic categories, never raw application or system logs.
startup_diagnostics() {
  sudo -n /usr/bin/timeout 5s journalctl -u "$service" --since "$1" -n 250 --no-pager -o cat |
    /usr/bin/node -e '
      let log = "";
      process.stdin.on("data", chunk => { log += chunk; });
      process.stdin.on("end", () => {
        const flags = log.match(/\b(?:EACCES|EPERM|EADDRINUSE|ENOMEM|ENOENT|ENOSPC|EROFS|MODULE_NOT_FOUND|ERR_REQUIRE_ESM|TypeError|SyntaxError|ReferenceError|RangeError|CHDIR|EXEC|Start request repeated too quickly|Static asset preparation failed|Failed to start|Control process exited|Main process exited|oom-kill|Killed process)\b/g) || [];
        const locations = log.match(/(?:server|scripts\/start-private-beta|lib\/(?:[a-z-]+\/)?[a-z-]+)\.js:\d+(?::\d+)?/g) || [];
        const statuses = log.match(/status=\d+(?:\/[A-Z_]+)?|result .(?:exit-code|signal|resources|timeout|oom-kill)./g) || [];
        console.log("Beta startup diagnostics:", [...new Set([...flags, ...locations, ...statuses])].slice(0, 16).join(" ") || "no known error markers");
      });'
}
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
    startup_diagnostics "@$activation_start" || true
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap cleanup EXIT

tar -xzf "$archive" -C "$staging"
(cd "$staging" && npm ci --omit=dev)
if [[ "${BETA_DEPLOY_MODE:-}" == repair ]]; then
  # Do not provision packages or rewrite a running service for a repair.
  systemctl is-active --quiet studybridge-notes-beta.socket
else
  bash "$staging/scripts/install-notes-converter.sh" beta studybridge-beta
fi
printf '%s\n' "$target" > "$staging/.release-commit"
sudo -n mkdir -p "$root/releases"
release="$(sudo -n mktemp -d "$root/releases/${target:0:12}.XXXXXXXX")"
sudo -n cp -a "$staging/." "$release/"
sudo -n chown -R root:root "$release"
sudo -n chmod 755 "$release"

# Validate the actual package before touching the live service or its data.
startup_diagnostics "30 minutes ago" || true
if [[ -n "$(systemctl show "$service" -p ExecStartPre --value)" ]]; then
  echo "Beta service has a pre-start hook."
fi
(cd "$release" && sudo -n -u studybridge-beta /usr/bin/env -i PATH=/usr/bin:/bin \
  /usr/bin/timeout -k 5s 45s /usr/bin/node scripts/beta-startup-check.js)

# Exercise the installed converter under the same identity as the beta app.
# These synthetic files stay in memory and do not touch any tester's courses.
(
  cd "$release"
  sudo -n -u studybridge-beta /usr/bin/node - <<'NODE'
const { Document, Packer, Paragraph } = require("docx");
const Presentation = require("pptxgenjs");
const { PDFDocument } = require("pdf-lib");
const { convertOffice } = require("./lib/note-import");
async function check() {
  const word = new Document({ sections: [{ children: [new Paragraph("Beta import check")] }] });
  const slides = new Presentation();
  slides.addSlide().addText("Beta import check", { x: 1, y: 1, w: 6, h: 1 });
  const samples = [
    ["check.docx", await Packer.toBuffer(word)],
    ["check.pptx", await slides.write({ outputType: "nodebuffer" })]
  ];
  for (const [name, bytes] of samples) {
    const pdf = await convertOffice(name, bytes, "/run/studybridge-notes-beta.sock");
    if ((await PDFDocument.load(pdf)).getPageCount() !== 1) throw Error("Invalid converted page count for " + name);
    console.log("Verified beta conversion of " + name);
  }
}
check().catch(error => { console.error(error.message); process.exitCode = 1; });
NODE
)

# The old program remains active until a fresh, recoverable beta checkpoint
# exists. Keep credentials unchanged during a repair-only activation.
active_commit="$(sudo -n cat "$current/.release-commit")"
if [[ -n "$wechat_file" && "${BETA_DEPLOY_MODE:-}" == repair ]]; then
  sudo -n cmp -s -- "$wechat_file" /etc/studybridge-beta/wechat.env || {
    echo "Beta configuration differs. Holding activation." >&2
    exit 1
  }
  rm -f -- "$wechat_file"
  wechat_file=""
fi
(cd "$release" && bash scripts/checkpoint-private-beta.sh "$active_commit")

# Only the beta service account may read the credentials. Atomic replacement
# leaves the main site and its configuration untouched.
if [[ -n "$wechat_file" ]]; then
  next_config="$(sudo -n mktemp /etc/studybridge-beta/wechat.env.XXXXXXXX)"
  sudo -n install -o root -g studybridge-beta -m 0640 -- "$wechat_file" "$next_config"
  sudo -n mv -Tf "$next_config" /etc/studybridge-beta/wechat.env
  rm -f -- "$wechat_file"
fi

# Only compare nonvolatile records. Keep digests off the deployment log.
study_signature() {
  (cd "$release" && sudo -n -u studybridge-beta /usr/bin/env -i PATH=/usr/bin:/bin \
    /usr/bin/node --max-old-space-size=512 scripts/beta-study-state.js "$1")
}
if [[ "${BETA_DEPLOY_MODE:-}" == repair ]]; then
  prior_study="$(study_signature before)"
  [[ "$prior_study" =~ ^[a-f0-9]{64}$ ]]
  echo "Beta repair preflight found no active study or creative tasks."
fi
link="$release.current"
sudo -n ln -s "$release" "$link"
if [[ ! -L "$current" ]]; then
  sudo -n mv -T "$current" "$release.previous"
  previous_directory="$release.previous"
fi
activation_start="$(date +%s)"
activation=1
sudo -n mv -Tf "$link" "$current"
sudo -n systemctl restart "$service"

# Send the same Host header as the beta proxy so the app checks its own routes.
probe=(curl -sS -H "Host: ${domain#https://}" --max-time 10 -o /dev/null -w '%{http_code}')
local_origin="http://127.0.0.1:$port"
signed_out="$("${probe[@]}" --retry 12 --retry-connrefused --retry-delay 1 "$local_origin/beta/signed-out")"
[[ "$signed_out" == 200 ]] || { echo "Beta sign-out probe returned HTTP $signed_out." >&2; exit 1; }
health="$("${probe[@]}" "$local_origin/api/health")"
[[ "$health" == 403 ]] || { echo "Anonymous beta API probe returned HTTP $health; expected 403." >&2; exit 1; }
public_status="$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$domain/beta/signed-out")"
[[ "$public_status" == 200 ]] || { echo "Public beta sign-out probe returned HTTP $public_status." >&2; exit 1; }
# A real beta process with its loaded configuration must produce a WeChat
# authorize redirect. Do not follow it or log identifiers or state.
if sudo -n test -s /etc/studybridge-beta/wechat.env; then
  curl --fail --silent --show-error --max-time 15 -A 'MicroMessenger beta-readiness' -D - -o /dev/null "$domain/beta/wechat/start" |
    /usr/bin/node -e '
      let headers = "";
      process.stdin.on("data", chunk => headers += chunk);
      process.stdin.on("end", () => {
        const value = /^location: ([^\r\n]+)/im.exec(headers)?.[1];
        const u = value && new URL(value);
        if (!u || u.origin !== "https://open.weixin.qq.com" || u.pathname !== "/connect/oauth2/authorize" ||
            u.searchParams.get("redirect_uri") !== "https://beta.studybridge.ink/api/auth/wechat/callback" ||
            u.searchParams.get("scope") !== "snsapi_base") process.exitCode = 1;
      });'
  echo "Verified beta WeChat authorization redirect."
else
  echo "WeChat test credentials are not configured."
fi
pid="$(systemctl show "$service" -p MainPID --value)"
test "$(sudo -n readlink -f "/proc/$pid/cwd")" = "$release"
test "$(sudo -n cat "$current/.release-commit")" = "$target"
if [[ "${BETA_DEPLOY_MODE:-}" == repair ]]; then
  # A concurrent edit must never be reversed or overwritten. Flag it for
  # review separately after the ordinary application health checks pass.
  if current_study="$(study_signature after)" && [[ "$prior_study" == "$current_study" ]]; then
    echo "Beta study records unchanged after activation."
  else
    echo "::warning::Beta records changed. Hold further releases for reconciliation."
  fi
fi
echo "Verified private beta deployment at $target"
