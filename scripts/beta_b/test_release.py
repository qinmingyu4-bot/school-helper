"""Offline contract and cutover tests using disposable directories only."""

import base64
import gzip
import json
from pathlib import Path
import os
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import authorize
import controller
import gate
import inventory
import recovery
import request
from transport import source

A, B = "a" * 40, "b" * 40
REQ = dict(format="studybridge-b-v1", production="2.0.0", base=A, target=B, source="1" * 64, dependencies="2" * 64)


class RetentionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.parent = root / "releases"
        self.parent.mkdir()
        self.current = root / "current"
        self.paths = {}
        for n in range(100, 108):
            rev = str(n).zfill(40)
            path = self.parent / (rev[:12] + ".b" + str(n))
            self.paths[n] = path
            path.mkdir()
            (path / ".release-commit").write_text(rev)
            for name in ["server.js", "package.json"]:
                (path / name).touch()
            for name in ["node_modules", "public"]:
                (path / name).mkdir()
            if n != 103:
                (root / f"96-b{n}-staff.conf.held-test").touch()
        self.current.symlink_to(self.paths[106])
        self.state = dict(serial=106, revision=str(106).zfill(40))
        self.ns = {}
        exec(source("gate.py", "retention.py"), self.ns)
        self.ns.update(ROOT=root, CURRENT=self.current, DROP=root, RUN=root,
                       trusted=Mock(), live=lambda: self.state, rollback_ready=lambda *_: True)
        self.req = dict(target=self.state["revision"], base=str(105).zfill(40))
        (root / "verified").write_text(json.dumps(dict(commit=A, state=self.state)))

    def test_success_preserves_failed_future_and_external_data(self):
        outside = self.parent.parent / "data"
        outside.write_text("preserved")
        (self.paths[100] / "public" / "link").symlink_to(outside)
        mounts = "1 0 1:1 / / rw - ext4 /dev/root rw"
        original = Path.read_text
        def read(path):
            return mounts if str(path) == "/proc/self/mountinfo" else original(path)
        with patch.object(Path, "read_text", read):
            result = self.ns["maintain"](self.req, A)
            self.assertEqual(result["removed"], 1)
            self.assertEqual(result["kept"], [self.paths[n].name for n in (106, 105, 104, 102, 101)])
            self.assertEqual(self.ns["maintain"](self.req, A)["removed"], 0)
        self.assertEqual(outside.read_text(), "preserved")
        self.assertTrue(all(self.paths[n].exists() for n in range(101, 108)))

    def test_gate_issues_receipt_only_after_independent_check(self):
        run = self.ns["RUN"]
        receipt = run / "verified"
        receipt.unlink()
        def complete(_):
            token = json.loads((run / "approval").read_text())["token"]
            (run / token).write_text("ready")
        self.ns.update(live=lambda: dict(revision=A), verify_target=Mock(side_effect=RuntimeError))
        mask = os.umask(0o077)
        self.addCleanup(os.umask, mask)
        with patch("time.sleep", complete), patch("builtins.print"):
            with self.assertRaises(RuntimeError):
                self.ns["action"](REQ, A)
            self.assertFalse(receipt.exists())
            self.state["production"] = REQ["production"]
            self.ns["verify_target"] = Mock(return_value=self.state)
            self.ns["action"](REQ, A)
            self.assertEqual(json.loads(receipt.read_text()), dict(commit=A, state=self.state))

    def test_unverified_or_wrong_base_never_prunes(self):
        for req, commit in [(self.req, B), (dict(self.req, base=B), A)]:
            with self.assertRaises(RuntimeError):
                self.ns["maintain"](req, commit)
        self.assertTrue(self.paths[100].exists())

    def test_current_and_missing_history_are_protected(self):
        with self.assertRaises(RuntimeError):
            self.ns["prune_packages"](self.state, [self.paths[106]], [self.paths[100]])
        with self.assertRaises(RuntimeError):
            self.ns["safe_package"](self.paths[106])
        self.assertTrue(self.current.exists())

    def test_mount_is_protected(self):
        with patch.object(Path, "read_text", return_value=f"1 0 1:1 / {self.paths[100]}/public rw"):
            with self.assertRaisesRegex(RuntimeError, "Mounted"):
                self.ns["safe_package"](self.paths[100])

    def test_cleanup_failure_is_separate_from_activation(self):
        with patch.object(controller, "remote", side_effect=RuntimeError), patch("sys.stderr", new=Mock()):
            controller.cleanup_after_deploy(REQ, A)


class ContractTests(unittest.TestCase):
    @patch("controller.http.client.HTTPSConnection")
    def test_proxy_error_only_during_confirmed_cold_stop(self, connection):
        response = connection.return_value.getresponse.return_value
        for stopped, expected in [(False, 503), (True, 502)]:
            response.status = expected
            controller.probe(True, stopped=stopped)
            for invalid in [200, 303, 504, 503 if stopped else 502]:
                response.status = invalid
                with self.assertRaisesRegex(RuntimeError, "Public B check failed"):
                    controller.probe(True, stopped=stopped)
        response.status = 502
        with self.assertRaisesRegex(RuntimeError, "Public B check failed"):
            controller.probe(False)
        with self.assertRaisesRegex(RuntimeError, "cannot be public"):
            controller.probe(False, stopped=True)

    def test_invalid_requests(self):
        gate.contract(json.loads(request.REQUEST.read_text()))
        for bad in [
            dict(format="legacy"),
            dict(target=A + ";"),
            dict(source=A),
            dict(base="main"),
            dict(host="other"),
        ]:
            with self.assertRaises(RuntimeError):
                gate.contract(dict(REQ, **bad))

    def test_baseline_reads_only_verified_public_inventory(self):
        files = {"releases/beta-updates.json": b'[{"id":"study"},{"id":"beta"}]'}
        with patch.object(request.http.client, "HTTPSConnection") as client:
            connection = client.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.return_value = b'{"version":"2.0.0","ids":["study"]}'
            self.assertEqual(request.production_baseline(files), "2.0.0")
            client.assert_called_once_with("studybridge.ink", timeout=12)
            connection.request.assert_called_once_with("GET", "/api/release-inventory",
                                                       headers={"Cache-Control": "no-cache"})
            for invalid in ["2.0", "01.2.3", "2.0.0-beta.110", "2.0.0\n", "2.0.0/../", 12, None]:
                response.read.return_value = json.dumps(dict(version=invalid, ids=["study"])).encode()
                with self.assertRaises(RuntimeError):
                    request.production_baseline(files)
                with self.assertRaises(RuntimeError):
                    gate.contract(dict(REQ, production=invalid))
            for ids in [[], ["unknown"], ["study", "study"], [42]]:
                response.read.return_value = json.dumps(dict(version="2.0.0", ids=ids)).encode()
                with self.assertRaises(RuntimeError):
                    request.production_baseline(files)
            response.status = 302
            with self.assertRaises(RuntimeError):
                request.production_baseline(files)

    def test_baseline_bound_to_package_reopens_offline_and_advances(self):
        files = {key: b"locked" for key in (
            "package.json", "package-lock.json", "lib/beta-ai-egress.js", "lib/beta-weather.js",
            "lib/study-transition.js", "scripts/start-private-beta.js", "lib/service-drain.js",
            "lib/feedback.js", "lib/app-version.js")}
        def command(app, *args):
            return B.encode() if args[0] == "rev-parse" else b""
        with patch.object(request, "git", command), patch.object(controller, "git", command), \
             patch.object(request, "archive", side_effect=lambda *args: files.copy()), \
             patch.object(request, "production_baseline", return_value="2.0.0") as lookup:
            args = dict(revision=A, production=None)
            req, before, after = request.plan(".", args, REQ["dependencies"], request.fingerprint(files))
            self.assertNotIn(gate.BASE_FILE, before)
            self.assertEqual(after[gate.BASE_FILE], b"2.0.0\n")
            diff = controller.delta(".", before, after)
            self.assertEqual(diff["modes"][gate.BASE_FILE], 0o644)
            self.assertNotEqual(req["source"], request.fingerprint(before))
            lookup.return_value = "2.1.0"
            state = dict(revision=B, production="2.0.0")
            same, prior, current = request.plan(".", state, REQ["dependencies"], req["source"])
            self.assertEqual(prior, current)
            self.assertEqual(same["production"], "2.0.0")
            self.assertEqual(lookup.call_count, 1)
            next_req, old, new = request.plan(".", dict(state, revision=A), REQ["dependencies"], req["source"])
            self.assertEqual(next_req["production"], "2.1.0")
            self.assertEqual(new[gate.BASE_FILE], b"2.1.0\n")
            self.assertNotEqual(req["source"], next_req["source"])
            with self.assertRaisesRegex(RuntimeError, "differs"):
                request.plan(".", dict(state, production="2.0.1"), REQ["dependencies"], req["source"])

    def test_baseline_file_is_mandatory_for_new_packages_and_verified_after_start(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(gate, "trusted") as trusted:
            root = Path(tmp)
            self.assertIsNone(gate.release_base(root))
            (root / "lib").mkdir()
            (root / "lib/app-version.js").touch()
            with self.assertRaisesRegex(RuntimeError, "Missing"):
                gate.release_base(root)
            file = root / gate.BASE_FILE
            file.write_bytes(b"2.0.0\n")
            self.assertEqual(gate.release_base(root), "2.0.0")
            trusted.assert_called_once_with(file)
            for value in [b"2.0.0", b"0.00.1\n", b"2.0.0\n\n"]:
                file.write_bytes(value)
                with self.assertRaises(RuntimeError):
                    gate.release_base(root)
        with patch.object(gate, "live", return_value=dict(revision=B, production="2.0.1")):
            with self.assertRaisesRegex(RuntimeError, "baseline mismatch"):
                gate.verify_target(REQ)

    def test_b_snapshot_capacity_and_transfer(self):
        size = 12 * 1024**2
        inventory.bound(299, size)
        for count, total in [(300, size), (20, size + 1), (4, 0)]:
            with self.assertRaisesRegex(ValueError, "combined bounds"):
                inventory.bound(count, total)
        payload = base64.b64encode(os.urandom(size)).decode()
        raw = json.dumps({"sample": payload}).encode()
        wire = gzip.compress(raw, 3, mtime=0)
        line = json.dumps(dict(kind="final", wire=base64.b64encode(wire).decode())).encode() + b"\n"
        self.assertLess(len(line), inventory.MAX_LINE_BYTES)
        self.assertEqual(controller.decode_backup(wire)["sample"], payload)
        with self.assertRaisesRegex(RuntimeError, "Invalid backup size"):
            controller.decode_backup(bytes(inventory.MAX_WIRE_BYTES + 1))
        with self.assertRaisesRegex(RuntimeError, "Oversized backup record"):
            controller.decode_backup(gzip.compress(bytes(inventory.MAX_RECORD_BYTES + 1)))

    def test_only_pinned_unattempted_notifications_may_wait(self):
        first, second = [dict(id=n, source="automatic", mail=dict(state="queued", attempts=0)) for n in ("a", "b")]
        pins = [inventory.digest(first), inventory.digest(second)]
        def count(messages, reviewed=pins):
            return inventory.reviewed_mail(dict(feedbackIssues=dict(enumerate(messages))), reviewed)
        self.assertEqual(count([second, first]), 2)
        self.assertEqual(count([first], pins[:1]), 1)
        self.assertEqual(count([]), 0)
        for messages in [[first, first], [dict(first, edited=True)], [first, second, dict(first, id="c")]]:
            with self.assertRaises(ValueError):
                count(messages)
        for change in [dict(attempts=1), dict(lease="claimed")]:
            unsafe = dict(first, mail=dict(first["mail"], **change))
            with self.assertRaises(ValueError):
                count([unsafe], [inventory.digest(unsafe)])
        with self.assertRaises(ValueError):
            count([first], [pins[0], pins[0]])

    def test_separate_user_review_and_unchanged_delivery_state(self):
        rows = [dict(id=n, source="user" if n == 3 else "automatic",
                     mail=dict(state="queued", attempts=0)) for n in range(4)]
        pins = list(map(inventory.digest, rows))
        def validate(records, reviewed=pins):
            return inventory.reviewed_mail(dict(feedbackIssues=dict(enumerate(records))), reviewed)
        self.assertEqual(validate(rows[::-1]), 4)
        for records, reviewed in [
            (rows, pins[::-1]), (rows, pins[:3]), (rows, pins + ["f" * 64]),
            (rows + [rows[3]], pins), ([dict(rows[3], note="changed")], pins),
            ([rows[3]], [pins[3]]), ([rows[0]], pins[1:] + [pins[0]])
        ]:
            with self.assertRaises(ValueError):
                validate(records, reviewed)
        for change in [dict(lease="held"), dict(leaseUntil=1), dict(attempts=1), dict(attempts=False)]:
            row = dict(rows[3], mail=dict(rows[3]["mail"], **change))
            with self.assertRaises(ValueError):
                validate([row], pins[:3] + [inventory.digest(row)])
        with tempfile.TemporaryDirectory() as root, patch.object(controller, "CONFIG", Path(root).resolve()):
            files = [controller.CONFIG / name for name in ("sealed-mail.digest", "sealed-mail-2.digest",
                     "sealed-mail-3.digest", "sealed-user-mail.digest")]
            for file, pin in zip(files, pins):
                file.write_text(pin)
                file.chmod(0o600)
            self.assertEqual(controller.reviewed_pins(), pins)
            files[1].unlink()
            with self.assertRaises(RuntimeError):
                controller.reviewed_pins()

    def test_release_programs_compile(self):
        compile(authorize.program(A, REQ), "gate", "exec")
        compile(controller.supervisor(), "worker", "exec")
        compile(source("inventory.py", "snapshot.py"), "snapshot", "exec")

    def test_wrong_base_cannot_claim_approval(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(gate, "RUN", Path(tmp)),
            patch.object(gate, "trusted"),
            patch.object(gate, "live", return_value=dict(revision="c" * 40)),
        ):
            with self.assertRaisesRegex(RuntimeError, "Stale"):
                gate.action(REQ, A)
            self.assertFalse((Path(tmp) / "approval").exists())

    def test_already_live_is_read_only(self):
        with (
            patch.object(gate, "live", return_value=dict(revision=B, production=REQ["production"])),
            patch.object(gate, "fingerprints", return_value=[REQ["source"], REQ["dependencies"]]),
        ):
            gate.verify_target(REQ)
            with self.assertRaisesRegex(RuntimeError, "mismatch"):
                gate.verify_target(dict(REQ, source="f" * 64))

    def test_policy_round_trip(self):
        tag = gate.layout(A, 101)
        code = " ".join([str(tag[0]), "phase101", str(tag[3]), A])
        pair = code, str(tag[1])
        nxt = gate.rebind(*pair, (A, 101), (B, 102))
        self.assertIn(B[:12] + ".b102", nxt[0])
        self.assertEqual(gate.rebind(*nxt, (B, 102), (A, 101)), pair)
        with self.assertRaises(RuntimeError):
            gate.validate_policy(*nxt, B, 102)

    def test_stale_source_and_unrelated_candidate(self):
        with tempfile.TemporaryDirectory() as tmp:

            def git(*args):
                return request.git(tmp, *args).decode().strip()

            git("init", "-q")
            for f in ["package.json", "package-lock.json", "server.js"]:
                (Path(tmp) / f).write_text("one")
            git("add", ".")
            git("-c", "user.name=Test", "-c", "user.email=a@example.test", "commit", "-qm", "base")
            rev = git("rev-parse", "HEAD")
            with self.assertRaisesRegex(RuntimeError, "differs"):
                request.plan(tmp, dict(revision=rev), REQ["dependencies"], "0" * 64)
            (Path(tmp) / "server.js").write_text("uncommitted")
            with self.assertRaisesRegex(RuntimeError, "Commit B changes"):
                request.plan(tmp, dict(revision=rev), REQ["dependencies"], "0" * 64)

    def test_rolling_copies_survive_repeated_releases(self):
        setting = "LOCAL_DB_BACKUP_RETENTION:'80'"
        self.assertEqual(gate.reserve_headroom(setting, 77), setting)
        self.assertEqual(gate.reserve_headroom(setting, 80), "LOCAL_DB_BACKUP_RETENTION:'82'")
        with self.assertRaises(RuntimeError):
            gate.reserve_headroom(setting, 118)

    def test_backup_path_escape(self):
        with self.assertRaisesRegex(RuntimeError, "Unsafe"):
            recovery.decoded({"creative-files/../../outside": {}})

    def test_destructive_legacy_interface_removed(self):
        cmd = request.REPO / "scripts/deploy-private-beta.sh"
        proc = subprocess.run(
            ["bash", "-s", "--", B, "/tmp/untrusted"], input=cmd.read_bytes(), capture_output=True
        )
        self.assertEqual(proc.returncode, 78)


class ConnectionTests(unittest.TestCase):
    def setUp(self):
        self.ns = {}
        exec(source("gate.py", "activate.py"), self.ns)
        self.now = 0

        def advance(seconds):
            self.now += 1

        self.ns["time"] = SimpleNamespace(monotonic=lambda: self.now, sleep=advance)

    def test_parse_socket_counters_and_queues(self):
        self.ns["run"] = Mock(return_value=(
            "0 0 127.0.0.1:4361 127.0.0.1:1234 sk:ab bytes_sent:36 bytes_received:501\n"
            "4 0 127.0.0.1:4361 127.0.0.1:2345 sk:cd bytes_received:20"
        ))
        self.assertEqual(self.ns["sockets"](), {"ab": (501, 36, True), "cd": (20, 0, False)})
        self.ns["run"] = Mock(return_value="0 0 missing socket identity")
        with self.assertRaises(RuntimeError):
            self.ns["sockets"]()

    def test_notices_can_drain_but_new_work_must_finish(self):
        self.ns["sockets"] = lambda: {"a": (700, 300 + 18 * (self.now // 25), True)}
        safe = self.ns["notification_guard"]()
        self.assertEqual(self.now, 50)
        self.assertTrue(safe())
        self.now += 25
        self.assertTrue(safe())
        for other in [{"b": (700, 354, True)}, {"a": (701, 354, True)},
                      {"a": (700, 355, True)}, {"a": (700, 372, True)}, {"a": (700, 354, False)}]:
            self.ns["sockets"] = lambda: other
            self.assertFalse(safe())
        self.ns["sockets"] = dict
        self.assertTrue(safe())

    def test_silent_connection_upload_chat_stream_and_queued_writes_block(self):
        for stats in [
            lambda: (900, 501, True),
            lambda: (900 + self.now, 300 + 18 * (self.now // 25), True),
            lambda: (900, 300 + 18 * (self.now // 10), True),
            lambda: (900, 300 + 18 * (self.now // 25), False),
        ]:
            self.now = 0
            self.ns["sockets"] = lambda: {"a": stats()}
            with self.assertRaisesRegex(RuntimeError, "active requests"):
                self.ns["notification_guard"]()

    def test_short_requests_finish_normally(self):
        self.ns["sockets"] = lambda: {"a": (700, 0, True)} if self.now < 4 else {}
        self.assertTrue(self.ns["notification_guard"]()())
        self.assertEqual(self.now, 4)


class TransitionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        ns = {}
        exec(source("gate.py", "activate.py"), ns)
        self.ns = ns
        ns.update(
            ROOT=root,
            CURRENT=root / "current",
            RUNTIME=root / "runtime",
            DROP=root / "drop",
            RUN=root / "run",
        )
        for directory in ["releases", "runtime", "drop", "run"]:
            (root / directory).mkdir()
        self.old = ns["layout"](A, 101)
        self.new = ns["layout"](B, 102)
        base, guard, unit, permit, marker = self.old
        marker.parent.mkdir(parents=True)
        marker.write_text("old")
        permit.write_text(A + "\n")
        unit.write_text("old-unit")
        ns["CURRENT"].symlink_to(base)
        self.state = dict(revision=A, pid="7", serial=101)
        self.events = []
        self.commands = []
        self.record = gzip.compress(b'{"dataset":{},"settings":{},"dirs":[]}')

        def stage(*args):
            self.new[4].parent.mkdir(parents=True)
            return b"new-unit"

        def ack(stage, raw=b""):
            self.events.append(stage)
            if stage == self.fail:
                raise RuntimeError("verification failed")

        self.fail = None
        ns.update(
            live=lambda *a: self.state,
            quiet=lambda: None,
            notification_guard=lambda: lambda: True,
            stage=stage,
            check_approval=lambda *a: "token",
            pwd=SimpleNamespace(getpwnam=lambda _: SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())),
            run=lambda *args: self.commands.append(args),
            local_probe=lambda *a: None,
            history=dict,
            stopped=lambda: True,
            receipt=lambda *a: lambda: True,
            require_ack=ack,
            wait_ready=Mock(),
            verify_target=Mock(),
            event=lambda k: self.events.append(k),
        )

    def attempt(self):
        self.ns["activate"](REQ, A, self.state, {"before": "0" * 64}, "token", lambda: self.record)

    def test_success_requires_both_seals_and_closed_and_public_probes(self):
        self.attempt()
        self.assertEqual(self.events, ["pre", "final", "closed", "public", "ready"])
        self.assertEqual(self.ns["CURRENT"].resolve(), self.new[0])
        self.assertFalse(self.old[3].exists())
        self.assertEqual(self.new[3].read_text(), B + "\n")
        self.ns["verify_target"].assert_called_once_with(REQ)

    def test_new_request_during_staging_keeps_admission_open_and_old_writer_running(self):
        self.ns["notification_guard"] = lambda: lambda: False
        self.ns["wait_for"] = lambda test, _, message: self.ns["check"](test(), message)
        with self.assertRaisesRegex(RuntimeError, "New B requests before closing admission"):
            self.attempt()
        self.assertEqual(self.ns["CURRENT"].resolve(), self.old[0])
        self.assertEqual(self.old[3].read_text(), A + "\n")
        self.assertFalse(self.new[3].exists())
        self.assertEqual(self.events, [])
        self.assertEqual(self.commands, [])

    def test_new_upload_after_closing_admission_restores_access_before_stop(self):
        self.ns["notification_guard"] = lambda: Mock(side_effect=[True, False])
        self.ns["wait_for"] = lambda test, _, message: self.ns["check"](test(), message)
        with self.assertRaisesRegex(RuntimeError, "Outstanding B requests"):
            self.attempt()
        self.assertTrue(self.old[3].exists())
        self.assertEqual(self.commands, [])

    def test_busy_never_closes_or_stops(self):
        self.ns["quiet"] = Mock(side_effect=RuntimeError("connected"))
        with self.assertRaisesRegex(RuntimeError, "connected"):
            self.attempt()
        self.assertTrue(self.old[3].exists())
        self.assertEqual(self.commands, [])

    def test_drift_while_staging_restores_access_and_keeps_the_old_writer(self):
        changed = gzip.compress(b'{"dataset":{"note":"updated"},"settings":{},"dirs":[]}')
        capture = Mock(side_effect=[self.record, changed])
        with self.assertRaisesRegex(RuntimeError, "State changed during staging"):
            self.ns["activate"](REQ, A, self.state, {"before": "0" * 64}, "token", capture)
        self.assertEqual(self.ns["CURRENT"].resolve(), self.old[0])
        self.assertEqual(self.old[3].read_text(), A + "\n")
        self.assertFalse(self.new[3].exists())
        self.assertEqual(self.commands, [])
        self.assertEqual(self.events, [])

    def test_pre_copy_failure_reopens_previous_without_restart(self):
        self.fail = "pre"
        with self.assertRaisesRegex(RuntimeError, "verification"):
            self.attempt()
        self.assertTrue(self.old[3].exists())
        self.assertEqual(self.commands, [])

    def test_cold_drill_failure_recovers_previous_program_only(self):
        self.fail = "final"
        with self.assertRaisesRegex(RuntimeError, "verification"):
            self.attempt()
        self.assertEqual(self.ns["CURRENT"].resolve(), self.old[0])
        self.assertEqual(self.old[3].read_text(), A + "\n")
        self.assertFalse(self.new[3].exists())

    def test_changed_database_never_automatically_restarts(self):
        self.ns["verify_after"] = Mock(side_effect=RuntimeError("changed"))
        self.ns["stopped"] = Mock(side_effect=[True, True, True, False])
        with self.assertRaisesRegex(RuntimeError, "changed"):
            self.attempt()
        self.assertFalse(self.old[3].exists())
        self.assertFalse(self.new[3].exists())

    def test_failed_public_probe_closes_new_release(self):
        self.fail = "public"
        with self.assertRaisesRegex(RuntimeError, "verification"):
            self.attempt()
        self.assertFalse(self.new[3].exists())
        self.assertFalse(self.old[3].exists())


if __name__ == "__main__":
    unittest.main()
