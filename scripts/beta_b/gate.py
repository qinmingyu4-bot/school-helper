"""Shared B release contract. The GitHub side can authorize and observe, never switch."""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import time

ROOT = Path("/opt/studybridge-beta")
CURRENT = ROOT / "current"
RUNTIME = ROOT / "runtime"
NODE = RUNTIME / "node-v22.24.0-linux-x64/bin/node"
SERVICE = "studybridge-beta.service"
DROP = Path("/etc/systemd/system") / (SERVICE + ".d")
RUN = Path("/run/studybridge-b-release")
CONTROL = ".private-beta-control"
SHA = r"[0-9a-f]{40}"
POLICY = "32468660a9ec1b32db03d5697b970b8825802f1e1c10995920199430d9d7e961"
UNIT = "a68121fbfbb7ccad4103f82787a659bdb54784c2cc4b6008459d9f9500cbfebb"
ORIGINAL = "2a58fcabff6568573e2dc78f0438d81841b2d94a"


def check(valid, message):
    if not valid:
        raise RuntimeError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()


BASE_FILE = ".release-base"
VERSION = r"(?:0|[1-9][0-9]{0,5})(?:[.](?:0|[1-9][0-9]{0,5})){2}"


def valid_version(value):
    return isinstance(value, str) and re.fullmatch(VERSION, value) is not None


def release_base(root):
    stamp = root / BASE_FILE
    if not os.path.lexists(stamp):
        check(not (root / "lib/app-version.js").exists(), "Missing B release baseline")
        return None  # Older packages predate the version label.
    trusted(stamp)
    raw = stamp.read_bytes()
    check(re.fullmatch(VERSION + r"\n", raw.decode("ascii")), "Invalid B release baseline")
    return raw[:-1].decode("ascii")


def contract(req):
    check(
        isinstance(req, dict) and set(req) == {"format", "base", "target", "source", "dependencies", "production"},
        "Expected a B release request",
    )
    check(req["format"] == "studybridge-b-v1", "Wrong release family")
    check(valid_version(req["production"]) or
          (req["production"] is None and req["base"] == req["target"]), "Invalid production baseline")
    for key in ("base", "target", "source", "dependencies"):
        check(
            re.fullmatch(SHA if key in ("base", "target") else r"[0-9a-f]{64}", req[key]),
            "Bad revision or digest",
        )
    return req


def run(*args):
    return subprocess.check_output(args, text=True, timeout=20, stderr=subprocess.DEVNULL).strip()


def props(fields):
    return dict(line.split("=", 1) for line in run("systemctl", "show", SERVICE, "-p", fields).splitlines())


def trusted(path, directory=False):
    st = path.lstat()
    check(
        path.resolve() == path
        and st.st_uid == 0
        and not st.st_mode & 0o022
        and (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode) and st.st_nlink == 1),
        "Invalid B release file permissions",
    )


def layout(revision, serial):
    check(re.fullmatch(SHA, revision) and type(serial) is int and 89 <= serial < 1000000, "Invalid B slot")
    base = ROOT / "releases" / (revision[:12] + ".b" + str(serial))
    return (
        base,
        RUNTIME / f"normal{serial}.cjs",
        DROP / f"96-b{serial}-staff.conf",
        RUNTIME / f"access{serial}.open",
        base / CONTROL / f"phase{serial}",
    )


def rebind(policy, unit, src, dst):
    old, n = src
    new, m = dst
    before = layout(old, n)
    after = layout(new, m)
    for a, b in [
        (str(before[0]), str(after[0])),
        (old, new),
        ("phase" + str(n), "phase" + str(m)),
        (str(before[3]), str(after[3])),
    ]:
        check(policy.count(a) == 1, "Unexpected B startup policy")
        policy = policy.replace(a, b)
    check(unit.count(str(before[1])) == 1, "Unexpected service preload")
    return policy, unit.replace(str(before[1]), str(after[1]))


def reserve_headroom(code, batches):
    match = re.search(r"LOCAL_DB_BACKUP_RETENTION:'([0-9]+)'", code)
    check(
        match and 80 <= int(match[1]) <= 119 and batches <= 117,
        "B rolling retention outside supported range",
    )
    return code[: match.start(1)] + str(max(int(match[1]), batches + 2)) + code[match.end(1) :]


def validate_policy(policy, unit, revision, serial):
    reserve_headroom(policy, 0)
    normalized = re.sub(r"LOCAL_DB_BACKUP_RETENTION:'[0-9]+'", "LOCAL_DB_BACKUP_RETENTION:'80'", policy)
    original = rebind(normalized, unit, (revision, serial), (ORIGINAL, 89))
    check(
        sha(original[0].encode()) == POLICY and sha(original[1].encode()) == UNIT,
        "B runtime policy changed. Review before deploying.",
    )


def live(opened=True):
    base = CURRENT.resolve(strict=True)
    check(CURRENT.is_symlink() and base.parent == ROOT / "releases", "Wrong beta release root")
    for d in (base, base.parent, RUNTIME, DROP):
        trusted(d, True)
    trusted(base / ".release-commit")
    rev = (base / ".release-commit").read_text().strip()
    match = re.fullmatch(r"([0-9a-f]{12})\.b([1-9][0-9]*)", base.name)
    check(match and match[1] == rev[:12], "Refusing a non-B release")
    n = int(match[2])
    _, guard, unit, permit, marker = layout(rev, n)
    for f in (guard, unit, NODE):
        trusted(f)
    validate_policy(guard.read_text(), unit.read_text(), rev, n)
    check(
        sha(NODE.read_bytes()) == "72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e",
        "Runtime mismatch",
    )
    p = props(
        "MainPID,ActiveState,Result,NRestarts,User,Group,ExecStart,WorkingDirectory,ReadWritePaths,DropInPaths,NeedDaemonReload,ProtectSystem,ProtectHome,PrivateTmp,NoNewPrivileges,LimitCORE,ExecMainStartTimestampMonotonic"
    )
    pid = p["MainPID"]
    check(
        p["User"] == p["Group"] == "studybridge-beta"
        and p["ActiveState"] == "active"
        and p["Result"] == "success"
        and int(pid) > 1
        and p["NRestarts"] == "0"
        and p["WorkingDirectory"] == str(CURRENT)
        and p["ReadWritePaths"] == str(CURRENT / CONTROL)
        and p["ProtectSystem"] == "strict"
        and p["ProtectHome"] == p["PrivateTmp"] == p["NoNewPrivileges"] == "yes"
        and p["LimitCORE"] == "0"
        and p["NeedDaemonReload"] == "no"
        and set(p["DropInPaths"].split()) == {str(unit), str(DROP / "metadata.conf")}
        and f"--require={guard} scripts/start-private-beta.js" in p["ExecStart"],
        "Unexpected B service",
    )
    proc = Path("/proc") / pid
    uid = pwd.getpwnam("studybridge-beta").pw_uid
    check(
        proc.stat().st_uid == uid
        and (proc / "cwd").resolve() == base
        and (proc / "exe").resolve() == NODE
        and run("pgrep", "-u", str(uid), "-x", "node") == pid,
        "Unexpected writer",
    )
    ctrl = marker.parent
    check(
        ctrl.resolve() == ctrl
        and ctrl.stat().st_uid == uid
        and stat.S_IMODE(ctrl.stat().st_mode) == 0o700
        and marker.resolve() == marker
        and marker.stat().st_uid == uid
        and marker.stat().st_nlink == 1
        and marker.stat().st_size < 600,
        "Invalid control directory",
    )
    state = json.loads(marker.read_bytes())
    check(
        [state[k] for k in ("pid", "phase", "boot", "roles", "unexpected")] == [int(pid), "ready", 6, 2, 0],
        "B startup or staff validation incomplete",
    )
    if opened:
        trusted(permit)
        check(permit.read_text() == rev + "\n", "Admission mismatch")
    else:
        check(not os.path.lexists(permit), "B must be closed")
    return dict(revision=rev, serial=n, pid=pid, started=p["ExecMainStartTimestampMonotonic"],
                production=release_base(base))


def fingerprints(base):
    groups = [[], []]
    for p in base.rglob("*"):
        rel = p.relative_to(base)
        if rel.parts[0] in (CONTROL, ".release-commit"):
            continue
        if p.is_symlink():
            check(
                p.lstat().st_uid == 0
                and p.parent == base / "node_modules/.bin"
                and (base / "node_modules") in p.resolve(strict=True).parents,
                "Unexpected link",
            )
            value = "link:" + os.readlink(p)
        else:
            st = p.lstat()
            check(st.st_uid == 0 and not st.st_mode & 0o022, "Writable release")
            if p.is_dir():
                continue
            check(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, "Unexpected file")
            value = sha(p.read_bytes())
        groups[int(rel.parts[0] == "node_modules")].append([str(rel), value])
    return [sha(canonical(sorted(items))) for items in groups]


def verify_target(req):
    state = live()
    check(state["revision"] == req["target"], "Wrong live B revision")
    check(state["production"] == req["production"], "B release baseline mismatch")
    check(fingerprints(CURRENT.resolve()) == [req["source"], req["dependencies"]], "B package mismatch")
    check(live() == state, "Changed during B verification")
    return state


def action(req, github_sha, timeout=1200):
    contract(req)
    check(re.fullmatch(SHA, github_sha), "Invalid GitHub revision")
    if live()["revision"] == req["target"]:
        verify_target(req)
        print("B already live. Verified package, startup policy and staff access. No restart.")
        return
    os.umask(0o077)
    RUN.mkdir(mode=0o700, exist_ok=True)
    trusted(RUN, True)
    with (RUN / "actions.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = live()
        if state["revision"] == req["target"]:
            verify_target(req)
            print("B already live. Verified package, startup policy and staff access. No restart.")
            return
        check(state["revision"] == req["base"] and req["base"] != req["target"], "Stale B base")
        permit = RUN / "approval"
        end = time.monotonic() + timeout
        permit.unlink(missing_ok=True)
        token = os.urandom(16).hex()
        with permit.open("x") as f:
            json.dump(dict(commit=github_sha, request=req, end=end, token=token, state=state), f)
        print("B base verified. Awaiting the independent backup and release controller.", flush=True)
        try:
            while time.monotonic() < end:
                if (RUN / token).is_file():
                    check((RUN / token).read_text() == "ready", "B controller stopped the release")
                    verified = verify_target(req)
                    # Bind maintenance to this successful activation and process.
                    receipt = RUN / ("verified-" + token)
                    with receipt.open("x") as stream:
                        json.dump(dict(commit=github_sha, state=verified), stream)
                    receipt.replace(RUN / "verified")
                    print("Verified B release", req["target"], f'{verified["production"]}-beta.{verified["serial"]}')
                    return
                time.sleep(3)
            raise RuntimeError("B controller timed out. No generic deployment fallback.")
        finally:
            permit.unlink(missing_ok=True)
            (RUN / token).unlink(missing_ok=True)
