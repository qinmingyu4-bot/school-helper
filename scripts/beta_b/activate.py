"""B-only supervisor. Sent together with gate.py, never imported from an app release."""

import base64
import gzip
import http.client
import resource
import secrets
import select
import shutil
import signal

BACKUPS = Path("/var/lib/studybridge-beta/backups")


def event(kind, **payload):
    print(json.dumps(dict(kind=kind, **payload), separators=(",", ":")), flush=True)


def wait_for(test, seconds, message):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if test():
            return
        time.sleep(0.3)
    raise RuntimeError(message)


def local_probe(route, expected):
    conn = http.client.HTTPConnection("127.0.0.1", 4361, timeout=5)
    try:
        conn.request(
            "GET",
            route,
            headers={"Host": "beta.studybridge.ink", "Connection": "close", "X-Forwarded-Proto": "https"},
        )
        response = conn.getresponse()
        check(response.status == expected, "Unexpected status " + route)
        response.read(4096)
    finally:
        conn.close()


def sockets():
    # Keep only local kernel socket IDs and counters. Never inspect HTTP data.
    rows = run("ss", "-HntieO", "state", "established", "sport", "=", ":4361")
    result = {}
    for row in rows.splitlines():
        fields = dict(re.findall(r"\b(sk|bytes_received|bytes_sent):([a-f0-9]+)", row))
        key = fields.get("sk")
        check(key and key not in result, "Missing or ambiguous socket identity")
        received = int(fields.get("bytes_received", 0))
        sent = int(fields.get("bytes_sent", 0))
        clear = row.split()[:2] == ["0", "0"]
        result[key] = (received, sent, clear)
    return result


def notification_guard():
    # Classmate SSE writes one 13-byte heartbeat plus chunk framing every 25s.
    # Chat and schedule streams pulse every 10s. Require two consecutive pulses
    # on the same socket and no input. Silence alone never qualifies a request.
    previous, pulses = {}, {}

    def sample():
        now = time.monotonic()
        current = sockets()
        for key in previous.keys() - current.keys():
            pulses.pop(key, None)
        for key, (received, sent, _) in current.items():
            before = previous.get(key)
            if not before or not received or received != before[0]:
                pulses.pop(key, None)
            elif sent != before[1]:
                if sent - before[1] != 18:
                    pulses.pop(key, None)
                else:
                    pulses[key] = (pulses.get(key, ()) + (now,))[-2:]
        previous.clear()
        previous.update(current)
        for key, (_, _, clear) in current.items():
            beats = pulses.get(key, ())
            if not clear or len(beats) != 2 or not 22 <= beats[1] - beats[0] <= 28 or now - beats[1] > 28:
                return False
        return True

    wait_for(sample, 60, "B still has active requests")
    allowed = previous.copy()

    def safe():
        # No new connections, uploads, queue backlog or non-heartbeat writes
        # may survive admission closure. A finished connection is harmless.
        for key, (received, sent, clear) in sockets().items():
            if key not in allowed or not clear:
                return False
            initial, baseline, _ = allowed[key]
            count, remainder = divmod(sent - baseline, 18)
            elapsed = time.monotonic() - pulses[key][-1]
            if received != initial or remainder or not 25 * count - 3 <= elapsed <= 25 * count + 28:
                return False
        return True

    return safe


def quiet():
    # Read-only inventory can run while a browser holds an event stream.
    # The cutover checks live HTTP work separately, before and after admission closes.
    check(
        not run(
            "systemctl", "list-jobs", "--no-legend", "--no-pager", SERVICE, "studybridge-notes-beta.socket"
        ),
        "Active systemd job",
    )
    check(
        run("systemctl", "show", "studybridge-notes-beta.socket", "--value", "-p", "NConnections") == "0",
        "Active conversion",
    )


def fresh(path, data, mode=0o644, owner=None):
    check(mode in (0o600, 0o644, 0o755), "Invalid file mode")
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_WRONLY, mode), "wb") as f:
        f.write(data)
        os.fchmod(f.fileno(), mode)
        if owner:
            os.fchown(f.fileno(), owner.pw_uid, owner.pw_gid)
        f.flush()
        os.fsync(f.fileno())


def receipt(folder, name, pid, owner, contents):
    token = secrets.token_hex(24)
    path = folder / (token + "." + pid)
    fresh(folder / name, token.encode(), 0o600, owner)

    def received():
        if not path.exists():
            return False
        st = path.lstat()
        return (
            path.resolve() == path
            and stat.S_ISREG(st.st_mode)
            and st.st_nlink == 1
            and st.st_uid == owner.pw_uid
            and st.st_size == len(contents)
            and path.read_bytes() == contents
        )

    return received


def stopped():
    if props("ActiveState")["ActiveState"] != "inactive":
        return False
    p = props("MainPID,Result,ExecMainCode,ExecMainStatus,NRestarts")
    check(
        p == dict(MainPID="0", Result="success", ExecMainCode="1", ExecMainStatus="0", NRestarts="0")
        and not run("ss", "-Hntl", "sport", "=", ":4361")
        and subprocess.run(
            ["pgrep", "-u", "studybridge-beta", "-x", "node"], capture_output=True
        ).returncode
        == 1,
        "No clean writer exit",
    )
    return True


def switch_link(dest):
    link = ROOT / (".next-b-" + secrets.token_hex(12))
    link.symlink_to(dest)
    os.replace(link, CURRENT)


def check_approval(sha_commit, req, state):
    path = RUN / "approval"
    trusted(path)
    approval = json.loads(path.read_bytes())
    # A saved permit from a cancelled workflow cannot authorize a later cut.
    with (RUN / "actions.lock").open("r") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            pass
        else:
            raise RuntimeError("GitHub release job no longer present")
    check(
        approval["commit"] == sha_commit
        and approval["request"] == req
        and approval["state"] == state
        and re.fullmatch("[0-9a-f]{32}", approval["token"])
        and approval["end"] > time.monotonic() + 60,
        "Missing, expired or stale B workflow approval",
    )
    return approval["token"]


def snapshot(owner, deferred, program, checker):
    quiet()
    raw = subprocess.run(
        ["/usr/bin/python3", "-I", "-B", "-c", program],
        capture_output=True,
        check=True,
        user=owner.pw_uid,
        group=owner.pw_gid,
        extra_groups=[],
        env={"PATH": "/usr/bin:/bin"},
        timeout=35,
        input=canonical(dict(node=str(NODE), checker=checker, deferred=deferred)),
    ).stdout
    quiet()
    return raw


def business(record):
    return sha(canonical({key: record[key] for key in ("dataset", "settings", "dirs")}))


def history():
    return {
        p.name: (p.stat().st_size, p.stat().st_mtime_ns, p.stat().st_ino)
        for p in BACKUPS.glob("studybridge-*.json")
    }


def verify_after(record, previous, batches):
    check(business(record) == business(previous), "Data or settings drift")
    now = history()
    check(batches.items() <= now.items(), "Prior backup changed")
    extra = set(now) - set(batches)
    check(len(extra) <= 1, "Unexpected rolling copies")
    if extra:
        name = extra.pop()
        file = BACKUPS / name
        check(
            "-startup-" in name and file.resolve() == file and file.stat().st_nlink == 1,
            "Unexpected startup copy",
        )
        db = record["dataset"]["beta.json"]
        check(
            file.stat().st_size == db["bytes"] and sha(file.read_bytes()) == db["sha"],
            "Invalid startup backup",
        )
        manifest = BACKUPS / (name + ".assets") / "manifest.json"
        check(
            manifest.resolve() == manifest and manifest.stat().st_size < 1000000, "Invalid backup manifest"
        )
        meta = json.loads(manifest.read_bytes())
        check(
            meta["mode"] == "local"
            and meta["files"] == [dict(name="database.json", bytes=db["bytes"], sha256=db["sha"])],
            "Unverified startup copy",
        )


def require_ack(stage, raw=b""):
    event(stage, wire=base64.b64encode(raw).decode())
    check(select.select([sys.stdin], [], [], 180)[0], "Mac controller timeout")
    check(
        sys.stdin.buffer.readline(120) == (stage + ":" + sha(raw) + "\n").encode(),
        "Mac verification failed",
    )


def free_slot(rev, serial):
    # A failed attempt is retained for diagnosis. Never silently reuse its files.
    for n in range(serial + 1, serial + 101):
        paths = layout(rev, n)
        if not any(os.path.lexists(p) for p in paths):
            return n, paths
    raise RuntimeError("No free B slot")


def stage(req, old, new, serial, next_serial, owner, package):
    base, guard, unit, _, _ = old
    dest, preload, drop, permit, marker = new
    check(not any(os.path.lexists(p) for p in new), "Target slot already exists")
    check(shutil.disk_usage(ROOT).free > 4 * 1024**3, "Low release space")
    check(fingerprints(base) == [package["before"], req["dependencies"]], "Base tree drift")
    code, config = rebind(
        guard.read_text(), unit.read_text(), (req["base"], serial), (req["target"], next_serial)
    )
    # Preserve every existing rolling copy during this cutover. Leave space
    # for one candidate startup and one recovery startup, without editing config.
    code = reserve_headroom(code, len(history()))
    validate_policy(code, config, req["target"], next_serial)
    shutil.copytree(
        base,
        dest,
        symlinks=True,
        ignore=lambda d, n: {CONTROL, ".release-commit"} if Path(d) == base else set(),
    )
    for name, content in package["delta"].items():
        path = Path(name)
        check(
            not path.is_absolute()
            and path.parts
            and ".." not in path.parts
            and path.parts[0] not in (CONTROL, ".release-commit", "node_modules", ".git")
            and path.name not in (".env", ".env.beta", "session.key"),
            "Invalid release path",
        )
        p = dest / path
        check(p.resolve() == p, "Unexpected symlink")
        if p.exists():
            trusted(p)
            p.unlink()
        if content is not None:
            p.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            fresh(p, base64.b64decode(content, validate=True), package["modes"][name])
    fresh(dest / ".release-commit", (req["target"] + "\n").encode())
    marker.parent.mkdir(mode=0o700)
    os.chown(marker.parent, owner.pw_uid, owner.pw_gid)
    check(release_base(dest) == req["production"], "Staged B baseline mismatch")
    check(fingerprints(dest) == [req["source"], req["dependencies"]], "Staged release mismatch")
    fresh(preload, code.encode())
    subprocess.run(
        [NODE, "--check", preload],
        user=owner.pw_uid,
        group=owner.pw_gid,
        extra_groups=[],
        capture_output=True,
        timeout=10,
        check=True,
    )
    return config.encode()


def wait_ready(revision, marker):
    wait_for(
        lambda: marker.is_file() and json.loads(marker.read_bytes())["phase"] == "ready",
        40,
        "B startup failed",
    )
    check(live(False)["revision"] == revision, "Unexpected B activation")
    local_probe("/beta", 503)
    time.sleep(4)
    check(live(False)["revision"] == revision, "B startup unstable")


def activate(req, commit, state, package, token, capture):
    owner = pwd.getpwnam("studybridge-beta")
    serial = state["serial"]
    old = layout(req["base"], serial)
    next_serial, new = free_slot(req["target"], serial)
    base, guard, unit, permit, marker = old
    dest, preload, drop, next_permit, next_marker = new
    folder = marker.parent / ".study-transition"
    prior = DROP / (unit.name + ".held-" + token)
    # Only use root-owned files. Keep the original permit on the same filesystem.
    held = RUNTIME / ("access-" + token + ".held")
    check(not any(os.path.lexists(p) for p in (folder, held, prior)), "Unfinished B transition")
    check(package["before"] != req["source"], "No B tree change")
    check(live() == state, "B base changed")
    quiet()
    safe = notification_guard()
    initial = capture()
    batches = history()
    check(len(batches) < 118, "Review rolling archive capacity before switching")
    config = stage(req, old, new, serial, next_serial, owner, package)
    check(live() == state and history() == batches, "B changed during staging")
    check(live() == state and check_approval(commit, req, state) == token, "B approval changed")
    quiet()
    wait_for(safe, 5, "New B requests before closing admission")
    stopped_requested = False
    verified_cold = False
    old_hidden = False
    try:
        permit.rename(held)
        local_probe("/beta", 503)
        quiet()
        wait_for(safe, 5, "Outstanding B requests after closing admission")
        folder.mkdir(mode=0o700)
        os.chown(folder, owner.pw_uid, owner.pw_gid)
        idle = receipt(folder, "request", state["pid"], owner, b"idle-v1")
        wait_for(idle, 15, "B has not drained")
        check(live(False) == state, "Process changed before stop")
        pre = capture()
        check(pre == initial, "State changed during staging")
        require_ack("pre", pre)
        check(capture() == pre and live(False) == state and idle(), "Drift before stop")
        drained = receipt(folder, "stop." + state["pid"], state["pid"], owner, b"drained-v1")
        quiet()
        wait_for(safe, 5, "Unexpected B traffic before stop")
        stopped_requested = True
        run("systemctl", "stop", "--no-block", SERVICE)
        wait_for(stopped, 45, "B stop timeout")
        check(idle() and drained(), "No clean drain receipt")
        final = capture()
        check(final == pre, "Cold state changed. Keep B closed for review.")
        verified_cold = True
        require_ack("final", final)
        check(stopped() and capture() == final and CURRENT.resolve() == base, "Cold state drift")
        check(check_approval(commit, req, state) == token, "Approval expired")
        fresh(drop, config)
        unit.rename(prior)
        old_hidden = True
        run("systemctl", "daemon-reload")
        check(stopped() and not os.path.lexists(next_permit), "Writer unexpectedly started")
        switch_link(dest)
        run("systemctl", "start", "--no-block", SERVICE)
        wait_ready(req["target"], next_marker)
        verify_after(json.loads(gzip.decompress(capture())), json.loads(gzip.decompress(final)), batches)
        check(check_approval(commit, req, state) == token, "B approval withdrawn")
        require_ack("closed")
        fresh(next_permit, (req["target"] + "\n").encode())
        local_probe("/beta", 303)
        local_probe("/app", 403)
        local_probe("/api/me", 403)
        require_ack("public")
        verify_target(req)
        event("ready")
    except BaseException:
        # Never overwrite a newer database or try to stop a second live writer.
        if os.path.lexists(next_permit):
            next_permit.rename(RUNTIME / ("access-" + token + ".quarantined"))
            raise
        if not stopped_requested:
            if held.exists() and live(False) == state:
                if folder.exists():
                    folder.rename(marker.parent / (".aborted-" + token))
                held.rename(permit)
        elif verified_cold and stopped() and capture() == final:
            # Only restore the previous program if the writer is proven cold and unchanged.
            if old_hidden:
                prior.rename(unit)
            if drop.exists():
                drop.rename(DROP / (drop.name + ".aborted-" + token))
                run("systemctl", "daemon-reload")
            switch_link(base)
            folder.rename(marker.parent / (".drained-" + token))
            marker.rename(marker.parent / (".phase-" + token))
            run("systemctl", "start", "--no-block", SERVICE)
            wait_ready(req["base"], marker)
            verify_after(
                json.loads(gzip.decompress(capture())), json.loads(gzip.decompress(final)), batches
            )
            held.rename(permit)
        raise


def supervise(program, checker):
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o022)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    line = sys.stdin.buffer.readline(32 * 1024**2)
    check(line.endswith(b"\n"), "Incomplete release request")
    job = json.loads(line)
    req = contract(job["request"])
    state = live()
    owner = pwd.getpwnam("studybridge-beta")

    def capture():
        return snapshot(owner, job["deferred"], program, checker)

    if job["mode"] == "preflight":
        check(state["revision"] == req["base"], "Unexpected B revision")
        data = json.loads(gzip.decompress(capture()))
        check(live() == state, "B changed during preflight")
        event("checked", files=data["scope"]["files"], batches=data["scope"]["batches"])
        return
    check(
        job["mode"] == "deploy" and req["base"] != req["target"] and state["revision"] == req["base"],
        "Unexpected base",
    )
    trusted(RUN, True)
    with (RUN / "controller.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check(job["state"] == state, "B process changed after verification")
        token = check_approval(job["commit"], req, state)
        try:
            activate(req, job["commit"], state, job["package"], token, capture)
        except BaseException:
            fresh(RUN / token, b"failed", 0o600)
            raise
        fresh(RUN / token, b"ready", 0o600)
