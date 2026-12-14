"""Read-only check for the isolated integration branch. Never promote this tree."""
import json
import subprocess
import sys

PRODUCTION = "96ee45aeee861f63a7f5394480d5520ab17c7901"
PRIVATE_BETA = "39a326ea14d3195cee3aee73807dcc5471046479"
PROJECT = "origin/codex/studybridge-remediation-20261214"
CATALOG = "releases/beta-updates.json"
# These modules have the same contract on both deployments. Keep the tier checks,
# draft rendering and file references in their environment-specific callers.
COMMON = (
    "lib/ai-costs.js", "lib/backup-creative.js", "lib/backup-imports.js",
    "lib/local-backup.js", "lib/material-files.js", "lib/problem-set.js",
    "lib/study-job-store.js", "lib/study-recovery.js", "lib/study-results.js",
    "lib/study-review-draft.js", "public/admin-usage.js", "public/study-drafts.js",
    "public/study-tasks.js", "lib/google-oauth.js", "public/admin.css",
)


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def check_variant(base, candidate):
    git("merge-base", "--is-ancestor", base, candidate)
    # Compare full records, not just IDs. An accidental edit can invalidate
    # an existing review even when the item count is unchanged.
    locked = [CATALOG, "release-plan.json", "package.json", "package-lock.json",
              ".github/workflows/deploy.yml", ".github/workflows/deploy-private-beta.yml"]
    changed = git("diff", "--name-only", base, candidate, "--", *locked)
    require(not changed, f"Unreviewed changes to release scope: {changed}")
    records = json.loads(git("show", f"{candidate}:{CATALOG}"))
    ids = {item["id"] for item in records}
    require(len(ids) == len(records), "Duplicate review ID")
    return ids


def check(project, combined):
    for ref, expected in (("origin/main", PRODUCTION), ("origin/codex/private-beta", PRIVATE_BETA)):
        require(git("rev-parse", ref) == expected, f"{ref} changed. Review new releases and rebuild both candidates.")
    git("merge-base", "--is-ancestor", project, combined)
    before = check_variant(PRODUCTION, project)
    after = check_variant(PRIVATE_BETA, combined)
    require(before <= after, "A shipped feature is missing from the integration inventory")
    extras = {"sb-fix-03-role", "beta-sample-courses"}
    require(extras <= after - before and len(after - before - extras) == 13, "Pending feature scope changed")
    changed = git("diff", "--name-only", project, combined, "--", *COMMON)
    require(not changed, f"Shared implementations diverged: {changed}")
    for path in COMMON:
        git("cat-file", "-e", f"{project}:{path}")
    # These beta-only features are outside the approved remediation diff.
    protected = ["lib/billing-passes.js", "lib/office-slide-routing.js", "lib/ai-usage.js",
                 "lib/ai-models.js", "lib/chat-file-library.js", "public/daily-checklist.js",
                 "public/creative-tools.js", "public/cheatsheet-print.js", "public/markdown.js",
                 "public/settings.js", "public/study-thinking.js"]
    for original, candidate in ((PRODUCTION, project), (PRIVATE_BETA, combined)):
        changed = git("diff", "--name-only", original, candidate, "--", *protected)
        require(not changed, f"Recheck changes outside the integration scope: {changed}")
    print(f"{len(before)} shipped IDs preserved, 13 pending features isolated, {len(COMMON)} shared files verified.")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Run from the isolated compatibility checkout with current remote-tracking refs.")
    check(PROJECT, "HEAD")
