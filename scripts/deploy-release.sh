#!/usr/bin/env bash
set -euo pipefail
umask 077

target="${1:?Expected deployment commit}"
cd "${2:-$HOME/school-helper}"
[[ "$target" =~ ^[a-f0-9]{40}$ ]] || exit 1
test -z "$(git status --porcelain --untracked-files=no)"
previous="$(git rev-parse HEAD)"
git merge-base --is-ancestor "$previous" "$target"
staging="$(mktemp -d "$PWD/.studybridge-deploy.XXXXXXXX")"
backup=""
restore_needed=0
dependencies_changed=0
push_config_changed=0
candidate_started=0

recover() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ] && [ "$restore_needed" -eq 1 ]; then
    echo "Release failed; restoring previous application code without restoring or deleting user data."
    if [ "$candidate_started" -eq 1 ]; then
      if ! pm2 stop studybridge; then
        echo "Could not stop the candidate; retained the rollback files at $staging." >&2
        exit "$result"
      fi
    fi
    if [ "$candidate_started" -eq 1 ]; then
      if ! node "$staging/candidate/scripts/verify-code-rollback.js" verify "$PWD" "$previous" "$target" "$backup"; then
        echo "Retained both releases for inspection. Automatic rollback blocked." >&2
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
    if [ "$candidate_started" -eq 1 ]; then
      port="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).port" "$backup/manifest.json")"
      [[ "$port" =~ ^[0-9]+$ ]] || exit 1
      curl --fail --silent --show-error --retry 15 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/api/health" -o "$backup/previous-health.json"
      curl --fail --silent --show-error "http://127.0.0.1:$port/app.js" -o "$backup/previous-app.js"
      node - "$backup" <<'NODE'
const fs = require("node:fs"), path = require("node:path");
const read = name => fs.readFileSync(path.join(process.argv[2], name));
const health = JSON.parse(read("previous-health.json"));
if (health.ok !== true || health.db !== JSON.parse(read("manifest.json")).mode ||
    !read("previous-app.js").equals(fs.readFileSync("public/app.js"))) {
  throw Error("Previous application could not be verified. Manual review required.");
}
NODE
    fi
    pm2 save
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap recover EXIT

# Prepare the exact release on the same filesystem while the old service is online.
mkdir "$staging/candidate"
git archive "$target" | tar -x -C "$staging/candidate"
node "$staging/candidate/scripts/verify-code-rollback.js" readers "$PWD" "$previous" "$target"
(cd "$staging/candidate" && npm ci --omit=dev)
bash "$staging/candidate/scripts/install-notes-converter.sh" main "$(id -un)"
test -d "$staging/candidate/node_modules"
test "$(git rev-parse HEAD)" = "$previous"
test -z "$(git status --porcelain --untracked-files=no)"

backup_root="${STUDYBRIDGE_RELEASE_BACKUP_ROOT:-$HOME/studybridge-release-backups}"
mkdir -p "$backup_root"
chmod 700 "$backup_root"
backup="$(mktemp -d "$backup_root/release-${target:0:12}-XXXXXXXX")"
git show "$target:scripts/release-backup.js" > "$backup/backup-runner.cjs"
printf '%s\n' "$previous" > "$backup/previous-commit.txt"

# Pause writes for a consistent backup of the database and authored files.
pm2 stop studybridge
restore_needed=1
node "$backup/backup-runner.cjs" "$PWD" "$backup" "$previous" "$target"
git merge --ff-only "$target"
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
