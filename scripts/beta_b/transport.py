"""Use the existing operator key and pinned server identity. No credentials in Git."""

import json
import os
import shlex
import stat
import subprocess
from pathlib import Path
from gate import check, sha, canonical

BASE = Path.home() / "Library/Application Support/StudyBridge-Beta-Recovery"
CONFIG = BASE / "Controller"
HERE = Path(__file__).resolve().parent
HOST_PIN = "ec2f5bfed35ea4f0753e9e99299cc2832c386c62316d02856816cc0b03e01af5"


def private(path, directory=False):
    s = path.lstat()
    check(
        path.resolve() == path
        and s.st_uid == os.getuid()
        and not s.st_mode & 0o077
        and (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode) and s.st_nlink == 1),
        "Invalid private operator path",
    )


def connection():
    for p in (BASE, CONFIG):
        private(p, True)
    for p in ("ssh-read", "known_hosts"):
        private(CONFIG / p)
    hosts = (CONFIG / "known_hosts").read_text().splitlines()
    key = "".join(" ".join(row.split()[1:3]) + "\n" for row in hosts if row.split()[1:2] == ["ssh-ed25519"])
    check(len(hosts) == 1 and sha(key.encode()) == HOST_PIN, "Incorrect B host identity")
    row = shlex.split((CONFIG / "ssh-read").read_text().splitlines()[-1])
    check(
        row[:2] == ["exec", "/usr/bin/ssh"] and row[-1] == "$command" and row[-4] == "-i",
        "Invalid SSH descriptor",
    )
    identity = row[-3].replace("$HOME/", str(Path.home()) + "/")
    check(Path(identity).is_absolute() and re_host(row[-2]), "Invalid operator endpoint")
    return [
        "/usr/bin/ssh",
        "-F",
        "/dev/null",
        "-S",
        "none",
        "-T",
        "-i",
        identity,
        "-oBatchMode=yes",
        "-oIdentitiesOnly=yes",
        "-oIdentityAgent=none",
        "-oForwardAgent=no",
        "-oStrictHostKeyChecking=yes",
        "-oUpdateHostKeys=no",
        "-oGlobalKnownHostsFile=/dev/null",
        '-oUserKnownHostsFile="' + str(CONFIG / "known_hosts") + '"',
        "-oHostKeyAlgorithms=ssh-ed25519",
        "-oConnectTimeout=15",
        "-oClearAllForwardings=yes",
        "-oServerAliveInterval=15",
        row[-2],
    ]


def re_host(value):
    import re

    return re.fullmatch(r"[a-z_][a-z0-9_-]*@[a-zA-Z0-9.-]+", value)


def source(*files):
    return "\n".join((HERE / file).read_text() for file in files)


def remote(code, timeout=90):
    args = connection() + ["cd / && sudo -n /usr/bin/python3 -I -B -"]
    p = subprocess.run(args, input=code.encode(), capture_output=True, timeout=timeout)
    if p.returncode:
        # No remote data or environment in diagnostics.
        import re

        raise RuntimeError("B remote verification failed at " + str(re.findall(rb"line (\d+)", p.stderr)))
    return json.loads(p.stdout)


def status():
    return remote(
        source("gate.py")
        + """
state=live()
fingerprints_now=fingerprints(CURRENT.resolve())
check(live()==state, 'B changed during inventory')
print(json.dumps([state, fingerprints_now]))
"""
    )
