"""Independent B075 encrypted copies and offline Mac restore drills."""

import base64
import json
import os
import re
import secrets
import shutil
import subprocess as sp
import tempfile
from pathlib import Path
from gate import check, canonical, sha, run
from transport import BASE, CONFIG, HERE, private

NODE = Path("/Applications/ChatGPT.app/Contents/Resources/node")
ENV = dict(HOME=str(Path.home()), PATH="/usr/bin:/bin", LANG="en_US.UTF-8")
PARTS = ("dataset", "settings")
DENY = [
    "/usr/bin/sandbox-exec",
    "-p",
    '(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (literal "/dev/null"))',
]


def boundary():
    for p in (BASE, BASE / "Tools", BASE / "Scratch.noindex", CONFIG):
        private(p, True)
    for name, wanted in [
        ("Access", "5416049ee5e6b1fabddeec24be857e46e375cb7566be6b11b2fae46879dded7a"),
        ("envelope.cjs", "51678a5e446deb3af8ae13855ae21eb60932403fbf4f5a8986059937bf06e1df"),
    ]:
        private(CONFIG / name)
        check(sha((CONFIG / name).read_bytes()) == wanted, "Unrecognized recovery utility")
    check(
        "FileVault is On" in run("/usr/bin/fdesetup", "status")
        and "[Excluded]" in run("/usr/bin/tmutil", "isexcluded", BASE)
        and shutil.disk_usage(BASE).free > 1024**3
        and NODE.is_file(),
        "Recovery environment unavailable",
    )


def put(path, data, mode=0o600):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode), "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    private(path)
    check(path.read_bytes() == data, "Write verification failed")


def flush(path):
    fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def envelope(tool, op, part, ident, context, payload):
    private(tool)
    check(sha(tool.read_bytes()) == sha((CONFIG / "Access").read_bytes()), "Keychain helper mismatch")
    r, w = os.pipe()
    try:
        try:
            sp.run(
                [tool, part, "read", ident],
                env=ENV,
                stdout=w,
                stderr=sp.PIPE,
                stdin=sp.DEVNULL,
                timeout=15,
                check=True,
            )
        finally:
            os.close(w)
        return sp.run(
            DENY + [NODE, CONFIG / "envelope.cjs", op, part, ident, str(r), context],
            input=payload,
            capture_output=True,
            env=ENV,
            pass_fds=(r,),
            timeout=25,
            check=True,
        ).stdout
    finally:
        os.close(r)


def prepare(stage, revision):
    ident = secrets.token_hex(16)
    name = f"B-{revision[:12]}-{stage}-{ident}"
    tool = BASE / "Tools" / ("Access-" + name)
    put(tool, (CONFIG / "Access").read_bytes(), 0o700)
    for part in PARTS:
        sp.run(
            [tool, part, "prepare", ident],
            env=ENV,
            stdin=sp.DEVNULL,
            capture_output=True,
            timeout=15,
            check=True,
        )
        probe = os.urandom(64)
        sealed = envelope(tool, "seal", part, ident, sha(probe), probe)
        check(envelope(tool, "open", part, ident, sha(probe), sealed) == probe, "Recovery probe failed")
    return BASE / name, tool, ident


def seal(slot, stage, state, record):
    dest, tool, ident = slot
    dest.mkdir(mode=0o700)
    binding = dict(
        format="B075",
        stage=stage,
        id=ident,
        release=state["revision"],
        instance=state["pid"] + "@" + state["started"],
        parts={k: sha(canonical(v)) for k, v in record.items()},
    )
    context = sha(canonical(binding))
    hashes = {}
    for part in PARTS:
        data = canonical(
            dict(
                binding=binding,
                section=part,
                files=record[part],
                dirs=record["dirs"] if part == "dataset" else [],
                counts=record["scope"],
            )
        )
        blob = envelope(tool, "seal", part, ident, context, data)
        put(dest / (part + ".b075"), blob)
        hashes[part] = sha(blob)
    receipt = canonical(dict(id=ident, stage=stage, context=context, sealed=hashes))
    put(dest / "batch.id", ident.encode())
    put(dest / "receipt.json", receipt)
    flush(dest)
    flush(BASE)
    return sha(receipt)


def recover(slot, receipt_hash):
    dest, tool, ident = slot
    receipt = (dest / "receipt.json").read_bytes()
    check(sha(receipt) == receipt_hash, "Receipt mismatch")
    info = json.loads(receipt)
    result = {}
    for part in PARTS:
        blob = (dest / (part + ".b075")).read_bytes()
        check(sha(blob) == info["sealed"][part], "Sealed copy mismatch")
        obj = json.loads(envelope(tool, "open", part, ident, info["context"], blob))
        check(
            obj["section"] == part and sha(canonical(obj["binding"])) == info["context"], "Binding mismatch"
        )
        result[part] = obj["files"]
        if part == "dataset":
            result.update(dirs=obj["dirs"], scope=obj["counts"])
    check(
        {k: sha(canonical(v)) for k, v in result.items()} == obj["binding"]["parts"], "Incomplete restore"
    )
    return result


def decoded(table, settings=False):
    files = {}
    if settings:
        check(set(table) == {"config", "wechat.env", "session.key"}, "Settings coverage")
    for name, row in table.items():
        check(
            re.fullmatch(r"[a-zA-Z0-9._/-]+", name)
            and not set(name.split("/")) & {"", ".", ".."}
            and (
                settings
                or name == "beta.json"
                or name.startswith(("material-files/", "creative-files/", "class-note-imports/"))
            ),
            "Unsafe snapshot path",
        )
        data = base64.b64decode(row["content"], validate=True)
        check(len(data) == row["bytes"] and sha(data) == row["sha"], "Snapshot bytes")
        files[name] = data
    return files


def drill(record, app, side):
    files = decoded(record["dataset"])
    settings = decoded(record["settings"], True)
    check(re.fullmatch(rb"[a-f0-9]{96}", settings["session.key"].strip()), "Session key format")
    scratch = BASE / "Scratch.noindex"
    with tempfile.TemporaryDirectory(dir=scratch, prefix="check-") as tmp:
        work = Path(tmp)
        secret = work / "settings"
        secret.mkdir(mode=0o700)
        for name, data in settings.items():
            put(secret / name, data)
        shutil.rmtree(secret)
        db = work / "readonly"
        db.mkdir(mode=0o700)
        for name in record["dirs"]:
            check(
                re.fullmatch(r"(material-files|creative-files|class-note-imports)(/[a-zA-Z0-9_.-]+)*", name)
                and ".." not in Path(name).parts,
                "Unsafe restore directory",
            )
            (db / name).mkdir(parents=True, exist_ok=True, mode=0o700)
        for name, data in files.items():
            put(db / name, data, 0o400)
        (db / "beta.json").rename(db / "database.json")
        profile = [
            "/usr/bin/sandbox-exec",
            "-D",
            "WORK=" + tmp,
            "-D",
            "ORIGINAL=" + str(db),
            "-D",
            "SCRATCH=" + str(scratch),
            "-D",
            "PROTECTED=" + str(BASE),
            "-f",
            HERE / "restore.sb",
        ]
        result = sp.run(
            profile + [NODE, HERE / "audit.cjs", side, app],
            env=dict(ENV, HOME=tmp, TMPDIR=tmp),
            cwd=work,
            capture_output=True,
            timeout=60,
            check=True,
        )
        report = json.loads(result.stdout)
        check(
            report["stage"] == 7 and report["unchanged"] and report["unauthenticated"] in (401, 403),
            "Restore drill",
        )
        (db / "database.json").rename(db / "beta.json")
        check(
            all((db / k).read_bytes() == v for k, v in files.items())
            and {str(p.relative_to(db)) for p in db.rglob("*") if p.is_file()} == set(files),
            "Restore drift",
        )
    check(not work.exists(), "Scratch cleanup failed")
