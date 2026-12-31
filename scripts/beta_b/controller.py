"""Mac entry point for private B releases. Only the public inventory is read from production."""

import argparse
import base64
import gzip
import http.client
import io
import json
import os
from pathlib import Path
import re
import resource
import shlex
import shutil
import subprocess as sp
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gate import canonical, sha, check, contract, POLICY, BASE_FILE
from inventory import MAX_LINE_BYTES, MAX_WIRE_BYTES, MAX_RECORD_BYTES
from request import REPO, REQUEST, BRANCH, git, plan, fingerprint
from transport import CONFIG, private, source, connection, status, remote
import recovery


def probe(closed, *, stopped=False):
    # The running admission gate serves 503. Only after the clean stop receipt,
    # with no upstream listener, does the public Nginx proxy serve 502.
    check(closed or not stopped, "A stopped service cannot be public")
    paths = (
        [("/beta", 502 if stopped else 503)]
        if closed
        else [("/beta", 303), ("/app", 403), ("/api/me", 403), ("/api/admin/ai-costs", 403)]
    )
    for route, expected in paths:
        c = http.client.HTTPSConnection("beta.studybridge.ink", timeout=10)
        try:
            c.request("GET", route)
            actual = c.getresponse().status
            check(actual == expected, f"Public B check failed at {route}: expected {expected}, received {actual}")
        finally:
            c.close()


def delta(app, before, after):
    changes = {k: base64.b64encode(v).decode() for k, v in after.items() if before.get(k) != v}
    changes.update({k: None for k in before.keys() - after.keys()})
    modes = {BASE_FILE: 0o644} if BASE_FILE in changes else {}
    for row in git(app, "ls-tree", "-rz", "HEAD").split(b"\0"):
        if not row:
            continue
        attr, name = row.split(b"\t", 1)
        if name.decode() in changes:
            modes[name.decode()] = 0o755 if attr.startswith(b"100755 ") else 0o644
    return dict(before=fingerprint(before), delta=changes, modes=modes)


def supervisor():
    scanner = source("inventory.py", "snapshot.py")
    checker = source("backlog.cjs")
    return source("gate.py", "activate.py") + f"\nsupervise({scanner!r},{checker!r})\n"


def receipt_path(req):
    return CONFIG / ("tested-" + sha(canonical(req)) + ".json")


def prepared(req):
    path = receipt_path(req)
    private(path)
    receipt = json.loads(path.read_bytes())
    check(
        receipt["request"] == req and 0 <= time.time() - receipt["tested"] < 86400,
        "Run prepare on this B candidate",
    )


def worktree(tmp, app, revision, name):
    checkout = tmp / name
    sp.run(["git", "clone", "--no-hardlinks", "-q", "--no-checkout", app, checkout], check=True)
    sp.run(["git", "-C", checkout, "checkout", "--detach", "-q", revision], check=True)
    # The exact Linux dependencies are checked on the host. Keep Mac dependencies
    # outside the archive and require the unchanged, tested lockfile.
    shutil.copytree(app / "node_modules", checkout / "node_modules", symlinks=True)
    return checkout


def test_candidate(app, req):
    with tempfile.TemporaryDirectory(prefix="studybridge-B-") as folder:
        tmp = Path(folder).resolve()
        lab = CONFIG / "lab"
        checkout = worktree(tmp, app, req["target"], "app")
        for name in ["tmp", "home", "evidence"]:
            (tmp / name).mkdir(mode=0o700)
        for name in ["env.sh", "linux89.sh", "local-native.cjs", "local-only.cjs"]:
            shutil.copyfile(lab / name, tmp / "evidence" / name)
        for name in ["lab.cjs", "mock.cjs", "normal89.cjs", "loop.part", "on-143.json", "tls.cnf"]:
            shutil.copyfile(lab / name, tmp / name)
        check(sha((tmp / "normal89.cjs").read_bytes()) == POLICY, "Unverified lab policy")
        (tmp / "candidate").symlink_to(checkout)
        git(checkout, "archive", "--format=tar.gz", "-o", tmp / "candidate.tgz", req["target"])
        env = ["bash", tmp / "evidence/env.sh", "node"]
        tests = sorted(str(p.relative_to(checkout)) for p in (checkout / "tests").glob("*.test.js"))
        check(tests, "Empty B test suite")
        sp.run(env + ["scripts/check.js"], cwd=checkout, check=True, timeout=240)
        result = sp.run(
            env + ["--test", "--test-concurrency=6"] + tests,
            cwd=checkout,
            stdout=sp.PIPE,
            stderr=sp.STDOUT,
            timeout=1200,
        )
        if result.returncode:
            sys.stderr.buffer.write(result.stdout[-4096:])
            raise RuntimeError("B tests failed")
        print(result.stdout.decode(errors="replace")[-230:], flush=True)
        sp.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-days",
                "1",
                "-keyout",
                "tmp/mock.key",
                "-out",
                "tmp/mock.crt",
                "-config",
                "tls.cnf",
            ],
            cwd=tmp,
            capture_output=True,
            check=True,
        )
        for cmd in [env + ["lab.cjs", tmp / "candidate"], ["bash", tmp / "evidence/linux89.sh"]]:
            job = sp.run(cmd, cwd=tmp, stdout=sp.PIPE, stderr=sp.STDOUT, timeout=360)
            check(
                job.returncode == 0
                and b"PASS anonymous denies" in job.stdout
                and b"PASS cost ledger 12" in job.stdout
                and job.stdout.count(b"single identity and unlimited usage and storage") == 2,
                "B local or Linux integration checks failed",
            )
        check(not git(checkout, "status", "--porcelain"), "Verification mutated the candidate")
        print("B roles, search, weather, storage, ledger, Linux and Nginx passed.")


def decode_backup(raw):
    check(0 < len(raw) <= MAX_WIRE_BYTES, "Invalid backup size")
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        data = stream.read(MAX_RECORD_BYTES + 1)
    check(len(data) <= MAX_RECORD_BYTES, "Oversized backup record")
    return json.loads(data)


def reviewed_pins():
    pins = []
    for index, name in enumerate(("sealed-mail.digest", "sealed-mail-2.digest",
                                  "sealed-mail-3.digest", "sealed-user-mail.digest")):
        pin = CONFIG / name
        if index and not os.path.lexists(pin):
            continue
        private(pin)
        digest = pin.read_text().strip()
        check(re.fullmatch("[a-f0-9]{64}", digest) and digest not in pins, "Invalid deferred-mail pin")
        check(len(pins) == index, "Missing earlier B notification review")
        pins.append(digest)
    return pins


def exchange(job, app=None):
    job["deferred"] = reviewed_pins()
    payload = canonical(job) + b"\n"
    check(len(payload) < 32 * 1024**2, "Split this large deployment into reviewed B releases")
    slots = {}
    if app is not None:
        for stage in ["pre", "final"]:
            slots[stage] = recovery.prepare(stage, job["request"]["target"])
    command = "cd / && sudo -n /usr/bin/python3 -I -B -c " + shlex.quote(supervisor())
    with sp.Popen(connection() + [command], stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE) as proc:
        try:
            proc.stdin.write(payload)
            proc.stdin.flush()
            stages = ["checked"] if app is None else ["pre", "final", "closed", "public", "ready"]
            for stage in stages:
                line = proc.stdout.readline(MAX_LINE_BYTES)
                if not line:
                    details = re.findall(rb"line (\d+)", proc.stderr.read())
                    raise RuntimeError("B verification stopped before " + stage + " at " + str(details))
                check(line.endswith(b"\n"), "Incomplete B release frame")
                msg = json.loads(line)
                check(msg["kind"] != "busy", "B has active connections. No cutover attempted.")
                check(msg["kind"] == stage, "Unexpected release stage")
                if stage == "checked":
                    print("B preflight passed, files", msg["files"], "rolling batches", msg["batches"])
                    continue
                if stage == "ready":
                    print("B live and verified", job["request"]["target"])
                    continue
                raw = base64.b64decode(msg["wire"], validate=True)
                if stage in slots:
                    probe(True, stopped=stage == "final")
                    record = decode_backup(raw)
                    if stage == "pre":
                        first = sha(raw)
                    else:
                        check(first == sha(raw), "Backup cut changed")
                    slot = slots[stage]
                    digest = recovery.seal(slot, stage, job["state"], record)
                    recovered = recovery.recover(slot, digest)
                    check(recovered == record, "Independent readback failed")
                    print("Sealed and verified", slot[0].name, flush=True)
                    if stage == "final":
                        for side, revision in [("recovery", "base"), ("projection", "target")]:
                            with tempfile.TemporaryDirectory(prefix="studybridge-drill-") as tmp:
                                checkout = worktree(Path(tmp), app, job["request"][revision], "app")
                                recovery.drill(recovered, checkout, side)
                                print("Offline restore verified", side, flush=True)
                else:
                    probe(stage == "closed")
                proc.stdin.write((stage + ":" + sha(raw) + "\n").encode())
                proc.stdin.flush()
            check(proc.wait(timeout=45) == 0, "Release session ended unexpectedly")
        finally:
            proc.stdin.close()


def approved_head(req):
    check(not git(REPO, "status", "--porcelain"), "Use a clean, pushed release controller checkout")
    commit = git(REPO, "rev-parse", "HEAD").decode().strip()
    ref = git(
        REPO, "ls-remote", "https://github.com/qinmingyu4-bot/school-helper.git", "refs/heads/" + BRANCH
    )
    check(
        ref.split()[0].decode() == commit and contract(json.loads(REQUEST.read_text())) == req,
        "GitHub and local B requests differ",
    )
    return commit


def wait_approval(commit, req, state):
    until = time.monotonic() + 600
    while time.monotonic() < until:
        ready = remote(
            source("gate.py")
            + """
p=RUN/'approval'
v=json.loads(p.read_bytes()) if p.exists() else {}
print(json.dumps([v.get('commit'),v.get('request'),v.get('state')]))
"""
        )
        if ready == [commit, req, state]:
            return
        time.sleep(6)
    raise RuntimeError("No matching GitHub Actions approval")


def cleanup_after_deploy(req, commit):
    # The independent gate releases actions.lock only after completing verification.
    try:
        result = remote(
            source("gate.py", "retention.py")
            + f"\nos.nice(12)\nprint(json.dumps(maintain({req!r}, {commit!r})))\n",
            timeout=300,
        )
        print("B release retention:", result, flush=True)
    except Exception as error:
        # Never send an already public release back through cutover or rollback.
        print("WARNING: B cleanup incomplete. Check release inventory.", type(error).__name__,
              file=sys.stderr, flush=True)


def main():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    cli = argparse.ArgumentParser()
    cli.add_argument("mode", choices=["status", "preflight", "prepare", "deploy"])
    cli.add_argument("--source", type=Path, default=REPO.parent / "StudyBridge-Beta-B")
    args = cli.parse_args()
    state, (current, deps) = status()
    label = f'{state["production"]}-beta.{state["serial"]}' if state["production"] else "legacy"
    print("B live", state["revision"], "slot", state["serial"], "version", label, flush=True)
    if args.mode == "status":
        probe(False)
        print("Tree", current, "dependencies", deps)
        return
    app = args.source.resolve(strict=True)
    req, before, after = plan(app, state, deps, current)
    if args.mode in ("prepare", "deploy") and req["target"] == state["revision"]:
        expected = contract(json.loads(REQUEST.read_text()))
        check(all(expected[k] == req[k] for k in ["target", "source", "dependencies", "production"]), "Wrong B source")
        probe(False)
        print("B already current. No restart.")
        return
    recovery.boundary()
    if args.mode in ["preflight", "prepare"]:
        if args.mode == "preflight" or req["base"] != req["target"]:
            exchange(dict(mode="preflight", request=req))
        if args.mode == "prepare":
            test_candidate(app, req)
            check(
                status() == [state, [current, deps]] and plan(app, state, deps, current)[0] == req,
                "Stale B candidate",
            )
            receipt_path(req).write_bytes(canonical(dict(request=req, tested=time.time())))
            REQUEST.write_text(json.dumps(req, indent=2) + "\n")
            print("Prepared B request for", req["target"], "production baseline", req["production"])
        return
    prepared(req)
    exchange(dict(mode="preflight", request=req))
    commit = approved_head(req)
    wait_approval(commit, req, state)
    check(approved_head(req) == commit, "Superseded release")
    exchange(
        dict(mode="deploy", commit=commit, request=req, state=state, package=delta(app, before, after)), app
    )
    cleanup_after_deploy(req, commit)
    active, digests = status()
    check(active["revision"] == req["target"] and active["production"] == req["production"]
          and digests == [req["source"], req["dependencies"]], "B changed after deployment")
    print(f'B active version {active["production"]}-beta.{active["serial"]}', flush=True)


if __name__ == "__main__":
    main()
