"""Read-only audit. Treat every historical file as bytes, never as code."""
import base64
import binascii
import gzip
import hashlib
import json
import re
import subprocess
from pathlib import Path

def git(*args):
    return subprocess.check_output(["git", *args])

assert git("rev-parse", "--is-shallow-repository").strip() == b"false"
refs = ["0aa53a72aa8a81decee8cc9dbc9d98bc365fbdcb", "202584b30a379cd677bd7bd52db96dcd57f585f9", "39a326ea14d3195cee3aee73807dcc5471046479", "f698b9fc903501be05c0e616b9dfe37334c739cf"]
names = re.findall(r"^\| \d\d \| \x60public/([a-z0-9.-]+)\x60", Path("docs/legacy-assets.md").read_text(), re.M)
assert len(set(names)) == len(names) == 54 and names[20] == "page-restore-patch.js"
assert set(names) == {p.name for p in Path("public").iterdir() if re.search(r"(fix|patch|router|rescue).*\.(js|css)$", p.name, re.I)}
for ref in refs:
    tree = dict((row.split("\t")[1],row.split()[2]) for row in git("ls-tree","-r",ref,"--","public").decode().splitlines())
    for n in names:
        body = (Path("public") / n).read_bytes()
        assert tree["public/"+n] == hashlib.sha1(b"blob %d\0" % len(body) + body).hexdigest(), (ref,n)
    print("MATCH14", ref, len(names))

for filename in ("docs/rollback/appjs-1.1.26.gz.b64","docs/restore/appjs-local-1126-codex.b64"):
    data = b"".join(Path(filename).read_bytes().split())
    try:
        decoded = base64.b64decode(data,validate=True)
        if ".gz." in filename:
            decoded = gzip.decompress(decoded)
        state = "decoded-unverified"
    except (binascii.Error, OSError, EOFError) as error:
        state = type(error).__name__
    active = subprocess.run(["git","grep","-l","-F",Path(filename).name,"--",".github/workflows","scripts","lib","server.js"],capture_output=True)
    assert active.returncode == 1, "Check active recovery reference"
    print("ARCHIVE14", filename, len(data), state, "no-active-references")

pieces = b"".join(Path(f"docs/restore/appjs-1126.part{i:02}.b64").read_bytes().strip() for i in range(1,5))
old = Path("docs/rollback/appjs-1.1.26.gz.b64").read_bytes().strip()
print("PARTS14",len(pieces), pieces == old[:11598]+old[11605:], old[11591:11598]==old[11598:11605])
try:
    raw = gzip.decompress(base64.b64decode(pieces,validate=True))
    raw.decode("utf8")
    oid = hashlib.sha1(b"blob %d\0" % len(raw)+raw).hexdigest()
    source = git("log","--all","--format=%H","--find-object="+oid,"--","public/app.js").decode().splitlines()
    same = [s for s in source if git("ls-tree",s,"--","public/app.js").split()[2:3] == [oid.encode()]]
    print("RESTORE14",len(raw),hashlib.sha256(raw).hexdigest(),oid,re.findall(rb'const VERSION = "([0-9.]+)"',raw)[:2],same[:3])
except (binascii.Error, OSError, EOFError, UnicodeError) as error:
    print("RESTORE14","not validated",type(error).__name__)

# Record one example per file and classification. Prefer explicit version numbers.
history = git("log", *refs, "--full-history", "--diff-merges=first-parent", "--raw", "--root", "--no-renames", "--no-abbrev", "--format=@%H", "--", "public","scripts","lib","src",".github","*.js","*.html","*.sh","*.py","*.css")
keep = re.compile(r"^(?:(?:public/(?!vendor/|assets/|fonts/)|scripts/|src/|lib/|\.github/(?:legacy-)?workflows/)[a-zA-Z0-9_./-]+|[a-zA-Z0-9_.-]+)\.(?:[cm]?js|tsx?|jsx|html?|css|sh|py|ya?ml)$", re.I)
blobs = {}
for raw in history.decode(errors="replace").splitlines():
    if raw.startswith("@"):
        rev = raw[1:]
    elif raw.startswith(":"):
        meta, src = raw.split("\t",1)
        oid = meta.split()[3]
        if oid != "0"*40 and keep.fullmatch(src):
            blobs.setdefault(oid,{}).setdefault(src,rev)
pat = re.compile(b"("+b"|".join(re.escape(n.encode()) for n in names)+rb")(?![a-zA-Z0-9_.-])(?:\?v=([0-9][0-9._-]{0,29}))?")
matches = {n:{} for n in names}
with subprocess.Popen(["git","cat-file","--batch"],stdin=subprocess.PIPE,stdout=subprocess.PIPE) as proc:
    for oid,paths in blobs.items():
        proc.stdin.write(oid.encode()+b"\n")
        proc.stdin.flush()
        meta = proc.stdout.readline().split()
        assert meta[:2] == [oid.encode(), b"blob"]
        b = proc.stdout.read(int(meta[2]))
        assert proc.stdout.read(1) == b"\n"
        if not any(t in b for t in (b"patch",b"fix",b"router",b"rescue")):
            continue
        for m in pat.finditer(b):
            if m.start() and b[m.start()-1] in b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-":
                continue
            n = m[1].decode()
            ver = m[2].decode() if m[2] else ""
            line = b.count(b"\n",0,m.start())+1
            left = b[max(b.rfind(b"\n",0,m.start())+1,m.start()-280):m.start()].lower()
            for src,sha in paths.items():
                if src == "public/"+n:
                    continue
                if src.startswith(".github/"):
                    kind = "archive"
                elif not src.startswith("public/"):
                    kind = "tool"
                elif re.search(rb"<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*[\x22\x27]?/?$", left):
                    kind = "tag"
                elif re.search(rb"(?:loadscript\w*\s*\(|\.src\s*=|\.href\s*=|import\s*\()\s*[\x22\x27\x60]/?$", left):
                    kind = "loader"
                else:
                    kind = "literal"
                pick = matches[n]
                if kind not in pick or (ver and not pick[kind][-1]):
                    pick[kind] = [kind,sha[:12],src,line,ver]
    proc.stdin.close()
    assert not proc.wait()
print("SCANNED14", len(blobs))
for i,n in enumerate(names,1):
    found = matches[n]
    example = next((found[k] for k in ("tag","loader","literal","tool","archive") if k in found), None)
    print("SOURCE14",json.dumps([i,n,example],separators=(",",":")))
