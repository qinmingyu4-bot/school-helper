"""Executed with inventory.py as the unprivileged service account. Stdout is a private pipe."""

import base64
import gzip
import pwd
import subprocess
import sys
import time
from pathlib import Path

DATA = Path("/var/lib/studybridge-beta")
SETTINGS = Path("/etc/studybridge-beta")


def capture():
    args = (DATA, SETTINGS, os.getuid(), os.getgid(), 0)
    scope = inventory(*args)
    out = dict(dataset={}, settings={}, dirs=[], scope=scope)

    def receive(name, data, private):
        group = out["settings" if private else "dataset"]
        ensure(name not in group, "duplicate")
        group[name] = dict(
            bytes=len(data), sha=hashlib.sha256(data).hexdigest(), content=base64.b64encode(data).decode()
        )

    inventory(*args, expected=scope, onfile=receive, ondir=out["dirs"].append)
    ensure(inventory(*args) == scope, "inventory changed")
    return out


def snapshot():
    ensure(pwd.getpwuid(os.getuid()).pw_name == "studybridge-beta", "wrong operator")
    args = json.load(sys.stdin)
    data = capture()
    db = base64.b64decode(data["dataset"]["beta.json"]["content"])
    state = json.loads(db)
    users = state["users"]
    ensure(
        len(users) == len(state["emailIndex"]) == 2
        and all(state["emailIndex"][u["email"]] == u["id"] for u in users.values()),
        "roster",
    )
    # Only the exact previously reviewed, deferred message can remain queued.
    mail = [
        m for m in state.get("feedbackIssues", {}).values() if m.get("mail", {}).get("state") == "queued"
    ]
    for m in mail:
        ensure(
            digest(m) == args["deferred"] and m["mail"]["attempts"] == 0 and "lease" not in m["mail"],
            "new mail",
        )
    result = subprocess.run(
        [args["node"], "-e", args["checker"]], input=db, capture_output=True, timeout=10, check=True
    )
    expected = {"feedback": 1} if mail else {}
    ensure(json.loads(result.stdout) == dict(pending=expected, checkedUsers=2), "pending work")
    time.sleep(1)
    ensure(data == capture(), "unstable snapshot")
    raw = json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    wire = gzip.compress(raw, 3, mtime=0)
    ensure(len(raw) <= 12 * 1024**2 and len(wire) <= 7 * 1024**2, "backup size")
    sys.stdout.buffer.write(wire)


snapshot()
