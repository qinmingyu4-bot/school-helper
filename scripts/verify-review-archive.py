"""Verify an inert review tarball against independently frozen Git and tree digests."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import tarfile
import unicodedata

# Only the reviewed, tracked root template may accompany the source files.
TEMPLATE = "51f6cea26a12c761697ec63ddeb13f8044850f74b8c2b62f663c08c28ed5b5a9"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def allowed(name):
    parts = name.split('/')
    require('\\' not in name and not any(ord(c) < 32 for c in name), 'invalid characters')
    for item in parts:
        part = item.casefold()
        require(part not in ('', '.', '..', '.git', 'node_modules', '.data'), 'excluded path')
        require(name == '.env.example' or not part.startswith('.env'), 'environment file')


def inspect(stream):
    seen, files, modes = set(), {}, {}
    for entry in stream:
        name = entry.name.removeprefix('./')
        require(entry.isdir() or entry.type in (tarfile.REGTYPE, tarfile.AREGTYPE), 'link or special file')
        if name != '.' or not entry.isdir():
            allowed(name)
        key = unicodedata.normalize('NFC', name).casefold()
        require(key not in seen, 'duplicate or alias')
        seen.add(key)
        require(not (entry.mode & 0o7000), 'special mode')
        if entry.isdir():
            require(name != '.env.example', 'template is not a file')
            continue
        data = stream.extractfile(entry).read()
        files[name] = hashlib.sha256(data).hexdigest()
        # Git SHA-1 is used only for matching existing object names.
        oid = hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()
        modes[name] = ('100755' if entry.mode & 0o111 else '100644', oid)
    require(files.get('.env.example') == TEMPLATE, 'missing or different template')
    return files, modes


def verify(archive, repo, commit, count, tree_digest):
    require(re.fullmatch('[a-f0-9]{40}', commit), 'expected a pinned commit')
    env = dict(os.environ, GIT_NO_LAZY_FETCH='1', GIT_ALLOW_PROTOCOL='', GIT_NO_REPLACE_OBJECTS='1')
    def git(*args):
        return subprocess.check_output(['git', '-C', repo, *args], env=env)
    require(git('cat-file', '-t', commit) == b'commit\n', 'not a commit')
    expected = {}
    for row in git('ls-tree', '-rz', commit).split(b'\0')[:-1]:
        meta, name = row.decode().split('\t', 1)
        mode, kind, oid = meta.split()
        require(kind == 'blob' and mode in ('100644', '100755'), 'unsupported Git entry')
        expected[name] = (mode, oid)
    with tarfile.open(archive, 'r:*') as stream:
        files, actual = inspect(stream)
    require(len(files) == count, 'file count mismatch')
    require(expected == actual, 'Git paths, bytes or executable flags differ')
    digest = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
    require(digest == tree_digest, 'source manifest mismatch')
    print(commit, len(files), digest, 'template, paths, modes, blobs and manifest match')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('archive', 'repo', 'commit', 'tree_digest'):
        parser.add_argument(key)
    parser.add_argument('count', type=int)
    verify(**vars(parser.parse_args()))
