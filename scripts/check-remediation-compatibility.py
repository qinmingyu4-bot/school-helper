"""Read-only check for the isolated integration branch. Never promote this tree."""
import json
import subprocess
import sys

PRODUCTION = "202584b30a379cd677bd7bd52db96dcd57f585f9"
ORIGINAL_RELEASE = "cebaeaf886f5a4533c84e3decd66cf196d34e9bc"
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
    "public/study-tasks.js", "lib/google-oauth.js", "public/admin.css", "tests/appearance.test.js",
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
    pending = {"chat-file-reference-chips", "wechat-web-signin", "daily-checklist-header-ddl",
               "study-daily-checklist-timeline"}
    require(after - before == extras | pending, "Pending feature scope changed")
    git("merge-base", "--is-ancestor", ORIGINAL_RELEASE, PRODUCTION)
    require(not git("diff", "--name-only", ORIGINAL_RELEASE, PRODUCTION, "--", CATALOG),
            "Patch changed the reviewed 1.41.0 inventory")
    promoted = set(json.loads(git("show", f"{ORIGINAL_RELEASE}:release-plan.json"))["features"])
    require(len(promoted) == 9 and promoted <= before, "Unexpected 1.41.0 feature selection")
    def promoted_records(ref):
        return {r["id"]: r for r in json.loads(git("show", f"{ref}:{CATALOG}")) if r["id"] in promoted}
    require(promoted_records(project) == promoted_records(combined), "Accepted record or date changed")
    changed = git("diff", "--name-only", project, combined, "--", *COMMON)
    require(not changed, f"Shared implementations diverged: {changed}")
    for path in COMMON:
        git("cat-file", "-e", f"{project}:{path}")
    # These paths must remain identical to the corresponding live environment.
    protected = ["lib/billing-passes.js", "lib/office-slide-routing.js", "lib/ai-usage.js",
                 "lib/ai-models.js", "lib/chat-file-library.js", "public/daily-checklist.js",
                 "public/creative-tools.js", "public/cheatsheet-print.js", "public/markdown.js",
                 "public/settings.js", "public/study-thinking.js", "public/appearance.js",
                 "lib/study-answer-detail.js", "public/schedule-voice.js", "lib/cheatsheet-pdf.js",
                 "lib/schedule-transcription.js", "public/learning-loop.css", "public/creative-tools.css",
                 "public/reply-typography.css", "public/mobile-navigation.js", "lib/creative-service.js"]
    for original, candidate in ((PRODUCTION, project), (PRIVATE_BETA, combined)):
        changed = git("diff", "--name-only", original, candidate, "--", *protected)
        require(not changed, f"Recheck changes outside the integration scope: {changed}")
    print(f"{len(before)} shipped IDs preserved, {len(pending)} pending features isolated, {len(COMMON)} shared files verified.")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Run from the isolated compatibility checkout with current remote-tracking refs.")
    check(PROJECT, "HEAD")
