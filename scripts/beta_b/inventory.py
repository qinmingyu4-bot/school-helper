"""Collect metadata, or read approved live-tree items only after a complete preflight. No SSH or export."""

import os, stat, re, hashlib, json
from contextlib import contextmanager


# Keep both transports bounded. The snapshot holds base64 file data and
# metadata, and its compressed form crosses the pipe in a base64 JSON line.
MAX_SOURCE_BYTES = 12 * 1024**2
MAX_RECORD_BYTES = 17 * 1024**2
MAX_WIRE_BYTES = 13 * 1024**2
MAX_LINE_BYTES = 4 * ((MAX_WIRE_BYTES + 2) // 3) + 128


def ensure(condition, why):
    if not condition:
        raise ValueError(why)


def stamp(st):
    return (
        st.st_dev,
        st.st_ino,
        st.st_nlink,
        st.st_size,
        st.st_uid,
        st.st_gid,
        st.st_mode,
        st.st_mtime_ns,
        st.st_ctime_ns,
    )


def digest(obj):
    return hashlib.sha256(json.dumps(obj, separators=(",", ":"), sort_keys=True).encode()).hexdigest()


def reviewed_mail(state, pins):
    # B disables feedback delivery. Only individually reviewed, unchanged
    # notifications may survive a switch. Never learn pins from a live release.
    ensure(isinstance(pins, list) and 1 <= len(pins) <= 4 and len(set(pins)) == len(pins)
           and all(re.fullmatch("[a-f0-9]{64}", pin) for pin in pins), "invalid mail pins")
    # The fourth slot is reserved for one separately reviewed user report.
    remaining = {pin: "user" if i == 3 else "automatic" for i, pin in enumerate(pins)}
    for message in state.get("feedbackIssues", {}).values():
        mail = message.get("mail", {})
        if mail.get("state") != "queued":
            continue
        key = digest(message)
        ensure(key in remaining and type(mail.get("attempts")) is int and mail["attempts"] == 0
               and "lease" not in mail and "leaseUntil" not in mail
               and message.get("source") == remaining[key], "new mail")
        del remaining[key]
    return len(pins) - len(remaining)


def bound(n, b):
    ensure(4 <= n <= 299 and 0 < b <= MAX_SOURCE_BYTES, "combined bounds")


def owner(item, s, service, group, owner_root):
    ensure(s.st_gid == group and s.st_nlink == 1, "private sharing")
    root_only = item == "wechat.env"
    ensure(
        s.st_uid == (owner_root if root_only else service)
        and stat.S_IMODE(s.st_mode) == (0o640 if root_only else 0o600),
        "private permissions",
    )


def inventory(beta, settings, service, group, owner_root, *, expected=None, onfile=None, ondir=None):
    origin = beta.lstat().st_dev
    entries = {}
    sizes = []
    links = {}
    aliases = {}
    archive = {}
    seen = set()
    dirs = {}

    def attr(fd, name):
        ensure(name not in ("", ".", "..") and re.fullmatch(r"[A-Za-z0-9_.-]{1,255}", name), "name")
        s = os.stat(name, dir_fd=fd, follow_symlinks=False)
        ensure(s.st_dev == origin and (stat.S_ISDIR(s.st_mode) or stat.S_ISREG(s.st_mode)), "mount or type")
        return s

    @contextmanager
    def folder(fd, name, label, owned):
        st = attr(fd, name)
        ensure(stat.S_ISDIR(st.st_mode) and (not owned or st.st_uid == service), "directory")
        sub = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
        try:
            ensure(stamp(st) == stamp(os.fstat(sub)), "directory replaced")
            if label is not None:
                ensure(label not in dirs and len(dirs) < 9000, "directories")
                dirs[label] = stamp(st)
                if ondir and (label.split("/")[0] in rootnames):
                    ondir(label)
            yield sub
            ensure(stamp(st) == stamp(os.fstat(sub)) == stamp(attr(fd, name)), "directory drift")
        finally:
            os.close(sub)

    @contextmanager
    def top(path, key):
        ensure(path.resolve(strict=True) == path, "root link")
        parent = os.open(str(path.parent), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            with folder(parent, path.name, key, key == "data") as fd:
                yield fd
        finally:
            os.close(parent)

    def record(fd, n, p, private=False):
        st = attr(fd, n)
        ensure(stat.S_ISREG(st.st_mode) and st.st_ino not in seen, "alias or type")
        if private:
            owner(n, st, service, group, owner_root)
            ensure(0 < st.st_size <= 131072, "private size")
        else:
            ensure(st.st_uid == service and st.st_size <= 6500000, "owner or size")
        if st.st_nlink != 1:
            ensure(p.startswith("material-files/"), "unexpected sharing")
            links[p] = [st.st_ino, st.st_nlink]
            aliases[p] = []
        ensure(not n.endswith(".tmp") and len(entries) < 299, "temp or too many")
        seen.add(st.st_ino)
        entries[p] = stamp(st)
        sizes.append(st.st_size)
        if onfile:
            ensure(
                expected
                and len(entries) <= expected["files"]
                and sum(sizes) <= expected["totalBytes"] <= MAX_SOURCE_BYTES,
                "read budget",
            )
            handle = os.open(n, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            try:
                ensure(stamp(os.fstat(handle)) == stamp(st), "descriptor changed")
                with os.fdopen(handle, "rb", closefd=False) as f:
                    b = f.read(st.st_size + 1)
                ensure(
                    len(b) == st.st_size and stamp(os.fstat(handle)) == stamp(st) == stamp(attr(fd, n)),
                    "read drift",
                )
                onfile(n if private else p, b, private)
            finally:
                os.close(handle)

    def live(fd, prefix):
        names = os.listdir(fd)
        ensure(len(names) <= 299 and prefix.count("/") <= 8, "scope depth")
        for name in sorted(names):
            child = prefix + "/" + name
            if stat.S_ISDIR(attr(fd, name).st_mode):
                with folder(fd, name, child, True) as sub:
                    live(sub, child)
            else:
                record(fd, name, child)

    rootnames = ("class-note-imports", "creative-files", "material-files")
    with top(settings, "config") as cfg, top(beta, "data") as main:
        ensure(
            set(os.listdir(cfg)) == {"config", "wechat.env"}
            and set(os.listdir(main)) == set(rootnames) | {"backups", "session.key", "beta.json"},
            "unexpected root",
        )
        for n in ("config", "wechat.env"):
            record(cfg, n, "private/" + n, True)
        record(main, "session.key", "private/session.key", True)
        record(main, "beta.json", "beta.json")
        for n in rootnames:
            with folder(main, n, n, True) as sub:
                live(sub, n)
        bound(len(entries), sum(sizes))
        with folder(main, "backups", "archives", True) as old:
            names = set(os.listdir(old))
            batches = {x for x in names if re.fullmatch(r"studybridge-.+[.]json", x)}
            ensure(0 < len(batches) < 120 and len(names) <= 480, "batch count")
            for name in sorted(batches):
                marker = attr(old, name)
                ensure(
                    stat.S_ISREG(marker.st_mode)
                    and marker.st_uid == service
                    and marker.st_nlink == 1
                    and marker.st_ino not in seen,
                    "batch marker",
                )
                archive[name] = stamp(marker)
                seen.add(marker.st_ino)
            ensure(
                all(x[:-10] in batches for x in names if x.endswith(".materials")), "unknown materials root"
            )

            def parts(fd, n, prefix):
                names2 = os.listdir(fd)
                ensure(len(names2) <= 512, "archive entries")
                for leaf in sorted(names2):
                    label = "/".join((n, *prefix, leaf))
                    if len(prefix) < 2:
                        ensure(re.fullmatch(r"[0-9a-f]{64}", leaf), "archive folder")
                        with folder(fd, leaf, label, True) as d:
                            parts(d, n, prefix + [leaf])
                    else:
                        ensure(re.fullmatch(r"[0-9a-f]{64}[.]json", leaf), "archive material")
                        st = attr(fd, leaf)
                        ensure(stat.S_ISREG(st.st_mode) and st.st_uid == service, "archive path")
                        path = "/".join(("material-files", *prefix, leaf))
                        if st.st_nlink > 1 and st.st_ino in seen:
                            ensure(links.get(path) == [st.st_ino, st.st_nlink], "wrong alias")
                            aliases[path].append(n)
                            archive[label] = stamp(st)

            for n in sorted(batches):
                name = n + ".materials"
                if name in names:
                    with folder(old, name, name, True) as tree:
                        parts(tree, n, [])
            ensure(all(len(aliases[p]) + 1 == r[1] for p, r in links.items()), "unbound alias")
    result = dict(
        files=len(entries),
        totalBytes=sum(sizes),
        settings=3,
        materialMultiLinks=len(links),
        aliases=sum(map(len, aliases.values())),
        batches=len(batches),
        membership=digest(aliases),
        source=digest([entries, archive, dirs, aliases]),
    )
    if expected is not None:
        ensure(result == expected, "tree drift")
    return result
