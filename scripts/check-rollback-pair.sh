#!/usr/bin/env bash
# Read-only. Always pass the recovery commit first, regardless of direction.
set -euo pipefail
previous="${1:?Expected full recovery commit}"
target="${2:?Expected full candidate commit}"
for rev in "$previous" "$target"; do
  [[ "$rev" =~ ^[a-f0-9]{40}$ ]] && [[ "$(git cat-file -t "$rev")" == commit ]] || {
    echo "Expected two available full commit IDs." >&2
    exit 1
  }
done
if [[ "$previous" == "$target" ]] || ! git merge-base --is-ancestor "$previous" "$target"; then
  echo "Recovery commit must be a distinct ancestor of the candidate." >&2
  exit 1
fi
# An original, unguarded server cannot acknowledge a safe stop or understand
# later request IDs. Do not attempt to install over it, even if the queue is empty.
for rev in "$previous" "$target"; do
  git cat-file -e "$rev:lib/study-transition.js" &&
    git cat-file -e "$rev:scripts/study-transition.js" &&
    git grep -qF 'studyTransition.canConfirmSaves(db)' "$rev" -- server.js &&
    git grep -qF 'studyTransition.acknowledgeStop(__dirname, db)' "$rev" -- server.js || {
      echo "Incompatible Study rollback target. Keep the current service running." >&2
      exit 1
    }
done
# One reviewed transition across the repository split. Pin the predecessor,
# candidate parent and EVERY tracked byte, including scripts and file modes.
# Normalize only the digest literal in this file to avoid a self-reference.
reviewed=809661c7554b4ffe3eaa6429f869cdbe2266577522c1ae0e84b2fdd862acca61
if [[ "$previous" == ff972be8e4e96e1a6bf1989944274b0bcabf3480 ]] &&
    git cat-file -e "$target:lib/release-journal.js" 2>/dev/null; then
  test "$(git show -s --format=%P "$target")" = e54b1915d1eb83c0e6cee5e39abed0444dbe66a6
  node - "$target" "$reviewed" <<'PIN'
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const [rev, expected] = process.argv.slice(2);
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16*1024*1024 });
const file = "scripts/check-rollback-pair.sh";
const guard = git("show", rev + ":" + file);
const tree = git("ls-tree", "-r", "--full-tree", rev);
const normalized = tree.replace(/^(100[0-7]{3} blob )\w+(\tscripts\/check-rollback-pair\.sh)$/m, "$1SELF$2");
const digest = createHash("sha256").update(normalized).update(guard.replace(/^reviewed=[a-f0-9]{64}$/m, "reviewed=SELF")).digest("hex");
if (normalized === tree || !guard.includes("\nreviewed=" + expected + "\n") || digest !== expected) {
  console.error("Unreviewed architecture tree. Repeat isolated cutover and rollback qualification.");
  process.exit(1);
}
PIN
  # The queue, external billing and storage formats must still be identical.
  git diff --quiet "$previous" "$target" -- lib/{study-transition,study-job-store,study-jobs,local-write-group,material-files,material-commit,aws-dynamodb,billing-store,billing-service,billing-identity,ai-cost-store,ai-usage-store}.js scripts/{release-backup,stage-client-assets,finish-release}.js
  # Only the root package version changes. Compare every other byte, including all dependencies.
  node - "$previous" "$target" <<'LOCK'
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const [old, next] = process.argv.slice(2);
for (const file of ["package.json", "package-lock.json"]) {
  const load = rev => execFileSync("git", ["show", rev + ":" + file], {encoding:"utf8"});
  const before = load(old), after = load(next);
  let upgraded = before.replace('    "version": "2.0.0",', '    "version": "3.0.0",');
  if (file === "package-lock.json") {
    upgraded = upgraded.replace('            "version": "2.0.0",', '            "version": "3.0.0",');
    assert.equal(JSON.parse(after).packages[""].version, "3.0.0");
  }
  assert.equal(JSON.parse(after).version, "3.0.0");
  assert.ok(upgraded === after, "Unexpected dependency or package change in " + file);
}
LOCK
  echo "architecture-200"
else
# Both sides must share the reviewed worker, request index and recovery format.
git diff --quiet "$previous" "$target" -- lib/release-journal.js scripts/release-replay.js lib/repositories shared lib/workers lib/integrations lib/routes/billing.js lib/study-{jobs,job-store,job-status,dispatch,results,recovery,review-draft,transition}.js \
  lib/{request-trace,ai-reply-stream,auth-api,private-beta,chat-file-library,chat-delivery,study-chat-writes}.js aws/configure-alipay.js lib/{ai-provider-result,ai-costs,ai-cost-store,ai-usage-store,billing-store,billing-identity,billing-service,coadmin-plus,ai-cost-reconciliation,ai-cost-guard,ai-usage,alipay-service,billing-passes}.js public/billing.js \
  scripts/{study-transition,verify-study-bootstrap,finish-release}.js lib/{problem-set,chat-write-store,community-store,schedule-store,mailbox-store,course-removal,file-cleanup,material-commit,local-store,local-write-group,service-drain,service-health}.js \
  lib/{file-environment,material-files,database,aws-dynamodb,manual-password-reset,learning-loop-store,local-backup,backup-imports,backup-creative,static-assets}.js \
  scripts/{deploy-release.sh,check-rollback-pair.sh,release-backup.js,stage-client-assets.js} || {
  echo "Study task compatibility needs a newly verified rollback target." >&2
  exit 1
}
fi
# Refuse an older deployment tool that could resume after a failed recovery.
for rev in "$previous" "$target"; do
  git cat-file -e "$rev:scripts/stage-client-assets.js" &&
    git cat-file -e "$rev:lib/material-files.js" &&
    git grep -qF 'require("./material-files").read(' "$rev" -- lib/database.js &&
    git grep -qF 'verify_recovery_source()' "$rev" -- scripts/deploy-release.sh &&
    git grep -qF 'verifyLive,' "$rev" -- lib/local-backup.js || {
      echo "Recovery verification missing. No changes made." >&2
      exit 1
    }
done
