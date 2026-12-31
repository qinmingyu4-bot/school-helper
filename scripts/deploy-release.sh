#!/usr/bin/env bash
set -euo pipefail
umask 077

target="${1:?Expected deployment commit}"
cd "${2:-$HOME/school-helper}"
[[ "$target" =~ ^[a-f0-9]{40}$ ]] || exit 1
test -z "$(git status --porcelain --untracked-files=no)"
previous="$(git rev-parse HEAD)"
mode="${3:-deploy}"
# The existing 2.0.0 checkout predates the architecture verifier. Only
# the exact baseline can use the candidate's pinned, stricter verifier.
case "$mode" in
  deploy|--keep-paused)
    if [[ "$previous" == ff972be8e4e96e1a6bf1989944274b0bcabf3480 ]] &&
        git cat-file -e "$target:lib/release-journal.js" 2>/dev/null; then
      pair="$(git show "$target:scripts/check-rollback-pair.sh" | bash -s -- "$previous" "$target")"
      test "$pair" = architecture-200
    else
      pair="$(bash scripts/check-rollback-pair.sh "$previous" "$target")"
    fi ;;
  --rollback) pair="$(bash scripts/check-rollback-pair.sh "$target" "$previous")" ;;
  *) exit 1 ;;
esac
marker="$PWD/.studybridge-recovery.json"
journal_started=0
owner="$target"
inherited_hold=0
if [[ "$pair" == architecture-200 && "$mode" == --rollback ]]; then
  test -f "$marker" && test ! -L "$marker" || exit 1
elif [ -e "$marker" ] || [ -L "$marker" ]; then
  echo "An active recovery journal requires its verified rollback target." >&2
  exit 1
fi
staging="$(mktemp -d "$PWD/.studybridge-deploy.XXXXXXXX")"
backup=""
rehearsal=""
restore_needed=0
dependencies_changed=0
applied_digest=""
candidate_started=0
held=0

verify_running() {
local phase="$1" port
port="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).port" "$backup/manifest.json")" || return 1
[[ "$port" =~ ^[0-9]+$ ]] && (( port > 0 && port <= 65535 )) || return 1
curl --connect-timeout 2 --max-time 5 --fail --silent --show-error --retry 15 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/api/health" -o "$backup/$phase-health.json" || return 1
curl --connect-timeout 2 --max-time 5 --fail --silent --show-error "http://127.0.0.1:$port/app.js" -o "$backup/$phase-app.js" || return 1
node - "$backup" "$phase" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const backup = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
const health = JSON.parse(fs.readFileSync(path.join(backup, process.argv[3] + '-health.json'), 'utf8'));
assert.equal(health.ok, true);
assert.equal(health.schedulePush?.configured, true, 'Schedule push keys are not loaded.');
assert.equal(health.schedulePush?.workerEnabled, true, 'Schedule push worker is not running.');
assert.equal(health.db, manifest.mode, 'Application switched database mode.');
assert.ok(fs.readFileSync(path.join(backup, process.argv[3] + '-app.js')).equals(fs.readFileSync('public/app.js')), 'Application is not serving the expected release.');
NODE
}

# Never reopen a writer over a damaged live store. The retained snapshot is
# evidence, not a replacement for records created while the candidate ran.
verify_recovery_source() {
  test "$(git rev-parse HEAD)" = "$previous" || return 1
  node - "$backup" "$previous" "$target" "$candidate_started" "$applied_digest" <<'CHECK'
const [directory, previous, target, started, digest] = process.argv.slice(2);
if (started === "1" && !/^[a-f0-9]{64}$/.test(digest)) process.exit(1);
require("./scripts/release-backup").prepareRecovery(process.cwd(), directory, previous, target,
  started === "1" ? digest : null).catch(() => { process.exitCode = 1; });
CHECK
}

# Verify the process manager actually persisted this writer and is
# pointing at the same live store. Do not print process environment values.
save_writer() {
  pm2 save || return 1
  if [ "$pair" = architecture-200 ]; then
    node - "$backup" <<'VERIFY'
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const root = process.cwd();
const live = require("./scripts/study-transition").instance(root);
const m = JSON.parse(fs.readFileSync(path.join(process.argv[2],"manifest.json")));
const proc = live.pm2_env;
const env = require("./lib/file-environment").fileEnvironment(fs.readFileSync(".env","utf8"), { ...proc, ...proc.env });
assert.ok(live.pid > 0 && proc.status === "online" && proc.pm_exec_path === path.join(root,"server.js"));
assert.ok((env.STUDYBRIDGE_DB || "local") === "local" && env.STUDYBRIDGE_PRIVATE_BETA !== "true");
assert.ok(path.resolve(root,env.LOCAL_DB_FILE || ".data/studybridge.json") === m.databaseFile && Number(env.PORT || 3000) === m.port);
const dump = path.join(process.env.PM2_HOME || path.join(require("node:os").homedir(),".pm2"), "dump.pm2");
require("./scripts/finish-release").savedProcess(proc, JSON.parse(fs.readFileSync(dump)));
VERIFY
  fi
}

recover() {
  result=$?
  trap - EXIT
  if [ -n "$rehearsal" ]; then rm -rf -- "$rehearsal" || echo "Private restore cleanup needs attention." >&2; fi
  if [ "$result" -ne 0 ] && [ "$restore_needed" -eq 1 ]; then
    echo "Release failed; restoring previous application code without restoring or deleting user data."
    if [ "$candidate_started" -eq 1 ]; then
      if ! node "$staging/candidate/scripts/study-transition.js" stop-candidate "$PWD" "$owner"; then
        echo "Could not stop the candidate; retained the rollback files at $staging." >&2
        exit "$result"
      fi
    fi
    if [ "$journal_started" -eq 1 ]; then
      node "$staging/candidate/scripts/release-replay.js" compare "$PWD" "$backup_root" "$previous" "$target" || exit "$result"
    fi
    # Both readers support private files. Preserve the current
    # references in place. verify_recovery_source checks every file before restart.
    if [ "$(git rev-parse HEAD)" != "$previous" ]; then
      git switch --detach "$previous"
    fi
    if [ "$dependencies_changed" -eq 1 ]; then
      if [ -e node_modules ] || [ -L node_modules ]; then
        mv node_modules "$staging/failed-dependencies"
      fi
      if [ -e "$staging/previous-dependencies" ] || [ -L "$staging/previous-dependencies" ]; then
        mv "$staging/previous-dependencies" node_modules
      fi
    fi
    if ! verify_recovery_source; then
      echo "Recovery source unverified. Keep writes paused, retain the backup and inspect $staging." >&2
      exit "$result"
    fi
    if [ "$journal_started" -eq 1 ]; then
      mv "$marker" "$backup/closed-recovery.json" || exit "$result"
    elif [[ "$pair" == architecture-200 && "$mode" == --rollback ]]; then
      # An attempted older writer may itself have changed data. Never
      # restart a journal against a different live state.
      node scripts/release-replay.js compare "$PWD" "$backup_root" "$target" "$previous" || exit "$result"
    fi
    if ! pm2 restart studybridge --update-env || ! verify_running recovered; then
      echo "Previous service not verified. Keep admission paused and inspect $staging." >&2
      exit "$result"
    fi
    save_writer || exit "$result"
  fi
  if [ "$held" -eq 1 ] && { [ "$result" -eq 0 ] || [ "$inherited_hold" -eq 0 ]; } &&
      { [ "$result" -ne 0 ] || [ "$mode" != "--keep-paused" ]; }; then
    node scripts/study-transition.js resume "$PWD" "$owner"
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap recover EXIT

# Prepare the exact release on the same filesystem while the old service is online.
mkdir "$staging/candidate"
git archive "$target" | tar -x -C "$staging/candidate"
(cd "$staging/candidate" && npm ci --omit=dev)
asset_tool="$staging/candidate/scripts/stage-client-assets.js"
node "$asset_tool" "$PWD" "$staging/candidate" --check
bash "$staging/candidate/scripts/install-notes-converter.sh" main "$(id -un)"
test -d "$staging/candidate/node_modules"
test "$(git rev-parse HEAD)" = "$previous"
test -z "$(git status --porcelain --untracked-files=no)"

backup_root="${STUDYBRIDGE_RELEASE_BACKUP_ROOT:-$HOME/studybridge-release-backups}"
# Fail while still serving traffic if local files or available space are inadequate.
backup_tool="$staging/candidate/scripts/release-backup.js"
node "$backup_tool" "$PWD" "$backup_root" "$previous" "$target" --preflight-restore
if [[ "$pair" == architecture-200 && "$mode" == --rollback && -d .study-transition ]]; then
  # A post-install configuration failure can leave the new version held.
  # Rechallenge the active writer under the original tag without reopening.
  owner="$previous"
  inherited_hold=1
  node scripts/study-transition.js recheck "$PWD" "$owner"
else
  node "$staging/candidate/scripts/study-transition.js" hold "$PWD" "$target"
fi
held=1
mkdir -p "$backup_root"
backup="$(mktemp -d "$backup_root/release-${target:0:12}-XXXXXXXX")"
# Use the staged backup implementation together with its exact dependencies.
printf '%s\n' "$previous" > "$backup/previous-commit.txt"

# Pause writes for a consistent backup of the database and authored files.
if ! node "$staging/candidate/scripts/study-transition.js" stop "$PWD" "$owner"; then
  # Neither resume admission nor risk another process on an uncertain exit.
  trap - EXIT
  echo "Shutdown not confirmed. Keep admission paused and inspect the writer. Retained $staging." >&2
  exit 1
fi
if [[ "$pair" == architecture-200 && "$mode" == --rollback ]]; then
  # No automatic restart on divergence, even if the JSON still parses.
  node scripts/release-replay.js compare "$PWD" "$backup_root" "$target" "$previous" || {
    trap - EXIT
    echo "Journal mismatch. Leave the writer stopped and preserve both trees." >&2
    exit 1
  }
fi
restore_needed=1
# A stalled copy must trigger the existing EXIT recovery before installing code.
rehearsal="$(mktemp -d "$backup_root/.restore-check.XXXXXXXX")"
node - "$backup_tool" "$PWD" "$backup" "$previous" "$target" --restore-check "$rehearsal" <<'BACKUP'
const { spawnSync } = require("node:child_process");
const result = spawnSync(process.execPath, process.argv.slice(2), {
  timeout: 120000, killSignal: "SIGKILL", stdio: ["ignore", "inherit", "inherit"]
});
if (result.error || result.status !== 0) process.exit(1);
BACKUP
rm -rf -- "$rehearsal"
rehearsal=""
if [[ "$pair" == architecture-200 && "$mode" != --rollback ]]; then
  node "$staging/candidate/scripts/release-replay.js" initialize "$PWD" "$backup" "$previous" "$target"
  journal_started=1
fi
# The writer is stopped. Preserve both sets of original entry assets in the
# checkout before switching, including for clients returning after recovery.
node "$asset_tool" "$PWD" "$staging/candidate"
if [ "$mode" = "--rollback" ]; then
  git switch --detach "$target"
else
  git merge --ff-only "$target"
fi
if [ -e node_modules ] || [ -L node_modules ]; then
  mv node_modules "$staging/previous-dependencies"
fi
dependencies_changed=1
mv "$staging/candidate/node_modules" node_modules

# Code and dependency activation must not change configuration or persisted data.
node - "$backup" <<'NODE'
const fs = require("node:fs/promises");
const path = require("node:path");
const { verifyFrozen } = require("./scripts/release-backup");
(async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(process.argv[2], "manifest.json"), "utf8"));
  await verifyFrozen(process.cwd(), manifest);
})().catch(() => {
  console.error("Production configuration/data verification failed. Private data is not included in this log.");
  process.exitCode = 1;
});
NODE

# This release is authorized to enable scheduled Web Push. Generate keys only on the server,
# after the private backup and unchanged-data check, and preserve valid keys on later releases.
node scripts/configure-web-push.js "$PWD/.env" "https://studybridge.ink" --ensure
applied_digest="$(node -p "require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync('.env')).digest('hex')")"
candidate_started=1
pm2 restart studybridge --update-env
verify_running live
# Apply to existing app virtual hosts only, after application verification. The
# installer validates and restores Nginx on failure; recover() restores app code.
if [ -f /etc/nginx/sites-available/studybridge-domain ] || [ -f /etc/nginx/sites-available/studybridge-ip ]; then
  sudo python3 aws/web-performance.py
fi
save_writer
if [[ "$pair" == architecture-200 && "$mode" == --rollback ]]; then
  mv "$marker" "$backup/closed-recovery.json"
fi
restore_needed=0
echo "Deployed $(node -p "require('./package.json').version") at $(git rev-parse HEAD). Private backup: $backup"
