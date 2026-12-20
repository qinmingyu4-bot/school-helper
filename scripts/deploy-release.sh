#!/usr/bin/env bash
set -euo pipefail
umask 077

target="${1:?Expected deployment commit}"
cd "${2:-$HOME/school-helper}"
[[ "$target" =~ ^[a-f0-9]{40}$ ]] || exit 1
test -z "$(git status --porcelain --untracked-files=no)"
previous="$(git rev-parse HEAD)"
mode="${3:-deploy}"
case "$mode" in
  deploy|--keep-paused) git merge-base --is-ancestor "$previous" "$target" ;;
  --rollback) git merge-base --is-ancestor "$target" "$previous" ;;
  *) exit 1 ;;
esac
# An original, unguarded server cannot acknowledge a safe stop or understand
# later request IDs. Do not attempt to install over it, even if the queue is empty.
for rev in "$previous" "$target"; do
  git cat-file -e "$rev:lib/study-transition.js" &&
    git cat-file -e "$rev:scripts/study-transition.js" &&
    git grep -qF 'studyTransition.acknowledgeStop(__dirname)' "$rev" -- server.js || {
      echo "Incompatible Study rollback target. Keep the current service running." >&2
      exit 1
    }
done
# Both sides must share the reviewed worker, request index and recovery format.
git diff --quiet "$previous" "$target" -- lib/study-{jobs,job-store,job-status,dispatch,results,recovery,review-draft,transition}.js \
  scripts/{study-transition,verify-study-bootstrap}.js lib/{problem-set,chat-write-store,material-commit,service-drain}.js || {
  echo "Study task compatibility needs a newly verified rollback target." >&2
  exit 1
}
staging="$(mktemp -d "$PWD/.studybridge-deploy.XXXXXXXX")"
backup=""
rehearsal=""
restore_needed=0
dependencies_changed=0
push_config_changed=0
candidate_started=0
held=0

recover() {
  result=$?
  trap - EXIT
  if [ -n "$rehearsal" ]; then rm -rf -- "$rehearsal" || echo "Private restore cleanup needs attention." >&2; fi
  if [ "$result" -ne 0 ] && [ "$restore_needed" -eq 1 ]; then
    echo "Release failed; restoring previous application code without restoring or deleting user data."
    if [ "$candidate_started" -eq 1 ]; then
      if ! node "$staging/candidate/scripts/study-transition.js" stop-candidate "$PWD" "$target"; then
        echo "Could not stop the candidate; retained the rollback files at $staging." >&2
        exit "$result"
      fi
    fi
    if [ "$candidate_started" -eq 1 ] && [ -f "$backup/manifest.json" ] && git cat-file -e "$target:scripts/material-compat.js" 2>/dev/null; then
      git show "$target:scripts/material-compat.js" > "$backup/material-compat.cjs"
      if ! node "$backup/material-compat.cjs" "$PWD" "$backup/manifest.json"; then
        echo "Retaining current code and private data; compatibility recovery requires inspection."
        exit "$result"
      fi
    fi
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
    if [ "$push_config_changed" -eq 1 ] && [ -f "$backup/environment.env" ]; then
      cp "$backup/environment.env" .env
      chmod 600 .env
    fi
    pm2 restart studybridge --update-env
    pm2 save
  fi
  if [ "$held" -eq 1 ] && { [ "$result" -ne 0 ] || [ "$mode" != "--keep-paused" ]; }; then
    node scripts/study-transition.js resume "$PWD" "$target"
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap recover EXIT

# Prepare the exact release on the same filesystem while the old service is online.
mkdir "$staging/candidate"
git archive "$target" | tar -x -C "$staging/candidate"
(cd "$staging/candidate" && npm ci --omit=dev)
bash "$staging/candidate/scripts/install-notes-converter.sh" main "$(id -un)"
test -d "$staging/candidate/node_modules"
test "$(git rev-parse HEAD)" = "$previous"
test -z "$(git status --porcelain --untracked-files=no)"

backup_root="${STUDYBRIDGE_RELEASE_BACKUP_ROOT:-$HOME/studybridge-release-backups}"
# Fail while still serving traffic if local files or available space are inadequate.
backup_tool="$staging/candidate/scripts/release-backup.js"
node "$backup_tool" "$PWD" "$backup_root" "$previous" "$target" --preflight-restore
node "$staging/candidate/scripts/study-transition.js" hold "$PWD" "$target"
held=1
mkdir -p "$backup_root"
backup="$(mktemp -d "$backup_root/release-${target:0:12}-XXXXXXXX")"
# Use the staged backup implementation together with its exact dependencies.
printf '%s\n' "$previous" > "$backup/previous-commit.txt"

# Pause writes for a consistent backup of the database and authored files.
if ! node "$staging/candidate/scripts/study-transition.js" stop "$PWD" "$target"; then
  # Neither resume admission nor risk another process on an uncertain exit.
  trap - EXIT
  echo "Shutdown not confirmed. Keep admission paused and inspect the writer. Retained $staging." >&2
  exit 1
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
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const backup = process.argv[2];
try {
const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
if (manifest.environmentSha256) {
  const current = crypto.createHash('sha256').update(fs.readFileSync('.env')).digest('hex');
  assert.equal(current, manifest.environmentSha256, 'Production configuration changed during deployment.');
}
if (manifest.mode === 'local') {
  const current = JSON.parse(fs.readFileSync(manifest.databaseFile, 'utf8'));
  const saved = JSON.parse(fs.readFileSync(path.join(backup, 'database.json'), 'utf8'));
  assert.ok(JSON.stringify(current) === JSON.stringify(saved), 'Production data changed during code installation.');
}
} catch {
  console.error('Production configuration/data verification failed. Private data is not included in this log.');
  process.exit(1);
}
NODE

# This release is authorized to enable scheduled Web Push. Generate keys only on the server,
# after the private backup and unchanged-data check, and preserve valid keys on later releases.
push_config_changed=1
node scripts/configure-web-push.js "$PWD/.env" "https://studybridge.ink" --ensure
candidate_started=1
pm2 restart studybridge --update-env
port="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).port" "$backup/manifest.json")"
[[ "$port" =~ ^[0-9]+$ ]] || exit 1
curl --fail --silent --show-error --retry 15 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/api/health" -o "$backup/live-health.json"
curl --fail --silent --show-error "http://127.0.0.1:$port/app.js" -o "$backup/live-app.js"
node - "$backup" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const backup = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
const health = JSON.parse(fs.readFileSync(path.join(backup, 'live-health.json'), 'utf8'));
assert.equal(health.ok, true);
assert.equal(health.schedulePush?.configured, true, 'Schedule push keys are not loaded.');
assert.equal(health.schedulePush?.workerEnabled, true, 'Schedule push worker is not running.');
assert.equal(health.db, manifest.mode, 'Application switched database mode.');
assert.ok(fs.readFileSync(path.join(backup, 'live-app.js')).equals(fs.readFileSync('public/app.js')), 'Application is not serving the expected release.');
NODE
# Apply to existing app virtual hosts only, after application verification. The
# installer validates and restores Nginx on failure; recover() restores app code.
if [ -f /etc/nginx/sites-available/studybridge-domain ] || [ -f /etc/nginx/sites-available/studybridge-ip ]; then
  sudo python3 aws/web-performance.py
fi
pm2 save
restore_needed=0
echo "Deployed $(node -p "require('./package.json').version") at $(git rev-parse HEAD). Private backup: $backup"
