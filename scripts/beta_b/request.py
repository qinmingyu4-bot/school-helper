"""Build a release request from two clean, independently identified B revisions."""

import io
import tarfile
import subprocess
from pathlib import Path
import re
from gate import check, canonical, sha, contract, SHA, CONTROL

BRANCH = "codex/private-beta"
REPO = Path(__file__).resolve().parents[2]
REQUEST = REPO / "releases/beta-b.json"


def git(app, *args):
    return subprocess.check_output(["git", "-C", app, *args])


def archive(app, rev):
    check(re.fullmatch(SHA, rev), "Use a full B commit")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(git(app, "archive", "--format=tar", rev))) as stream:
        for f in stream:
            if f.isdir():
                continue
            path = Path(f.name)
            check(
                f.isfile()
                and not path.is_absolute()
                and ".." not in path.parts
                and path.parts[0] not in (CONTROL, ".release-commit", "node_modules", ".git")
                and path.name not in (".env", ".env.beta", "session.key")
                and f.name not in files,
                "Unsafe B archive member",
            )
            files[f.name] = stream.extractfile(f).read()
    return files


def fingerprint(files):
    return sha(canonical(sorted([k, sha(v)] for k, v in files.items())))


def plan(app, state, deps, current):
    check(not git(app, "status", "--porcelain"), "Commit B changes before preparing the release")
    src = state["revision"]
    target = git(app, "rev-parse", "HEAD").decode().strip()
    git(app, "merge-base", "--is-ancestor", src, target)
    before = archive(app, src)
    check(fingerprint(before) == current, "Local base differs from the running B package")
    after = archive(app, target)
    for key in ("package.json", "package-lock.json"):
        check(before[key] == after[key], "New dependencies need a verified Linux dependency bundle first")
    for key in (
        "lib/beta-ai-egress.js",
        "lib/beta-weather.js",
        "lib/study-transition.js",
        "scripts/start-private-beta.js",
        "lib/service-drain.js",
        "lib/feedback.js",
    ):
        check(after[key] == before[key], "Review the B service policy for changes to " + key)
    req = contract(
        dict(
            format="studybridge-b-v1", base=src, target=target, source=fingerprint(after), dependencies=deps
        )
    )
    return req, before, after
