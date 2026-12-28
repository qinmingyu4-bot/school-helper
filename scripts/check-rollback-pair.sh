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
# Both sides must share the reviewed worker, request index and recovery format.
git diff --quiet "$previous" "$target" -- lib/repositories shared lib/workers lib/integrations lib/routes/billing.js lib/study-{jobs,job-store,job-status,dispatch,results,recovery,review-draft,transition}.js \
  lib/{request-trace,ai-reply-stream,auth-api,private-beta,chat-file-library,chat-delivery,study-chat-writes}.js aws/configure-alipay.js lib/{ai-provider-result,ai-costs,ai-cost-store,ai-usage-store,billing-store,billing-identity,billing-service,coadmin-plus,ai-cost-reconciliation,ai-cost-guard,ai-usage,alipay-service,billing-passes}.js public/billing.js \
  scripts/{study-transition,verify-study-bootstrap,finish-release}.js lib/{problem-set,chat-write-store,community-store,schedule-store,mailbox-store,course-removal,file-cleanup,material-commit,local-store,local-write-group,service-drain,service-health}.js \
  lib/{file-environment,material-files,database,aws-dynamodb,manual-password-reset,learning-loop-store,local-backup,backup-imports,backup-creative,static-assets}.js \
  scripts/{deploy-release.sh,check-rollback-pair.sh,release-backup.js,stage-client-assets.js} || {
  echo "Study task compatibility needs a newly verified rollback target." >&2
  exit 1
}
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
