"""One-release recovery drill. Never start the web app or use live DB paths."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
TARGET = '96ee45aeee861f63a7f5394480d5520ab17c7901'
BEFORE = 'ef83d02fdeb5d2cb933f13e089c7cf3bca0bc7e0'
MB = 1024**2
STAGE = 'preflight'


def check(ok):
    if not ok:
        raise ValueError('failed invariant')


def folder(p):
    check(not p.is_symlink() and p.is_dir() and p.resolve() == p)
    return p


def regular(p):
    check(not p.is_symlink() and p.is_file() and p.resolve() == p)
    return p


def fingerprint(p):
    digest = hashlib.sha256()
    with regular(p).open('rb') as f:
        for chunk in iter(lambda: f.read(MB), b''):
            digest.update(chunk)
    return (p.stat().st_size, digest.hexdigest())


def inventory(directory):
    items = {}
    for p in folder(directory).iterdir():
        if p.is_dir():
            items.update({p.name + '/' + name: fp for name, fp in inventory(p).items()})
        else:
            items[p.name] = fingerprint(p)
    return items


def head(root):
    return subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'],
                                   stderr=subprocess.DEVNULL, text=True).strip()


def measure_memory():
    stat = Path('/proc/meminfo')
    if not stat.exists():
        return 4096
    return int(re.search(r'MemAvailable:\s+(\d+)', stat.read_text())[1]) // 1024


def run(backup, root, scratch, deps):
    global STAGE
    started = time.monotonic()
    STAGE = 'manifest'
    folder(backup)
    check(backup.stat().st_mode & 0o077 == 0)
    manifest = regular(backup / 'manifest.json')
    stamp = fingerprint(manifest)
    m = json.loads(manifest.read_bytes())
    check(m['format'] == 1 and m['mode'] == 'local')
    check(m['targetCommit'] == TARGET and m['previousCommit'] == BEFORE)
    at = int(datetime.datetime.fromisoformat(m['createdAt'].replace('Z','+00:00')).timestamp()*1000)
    db, = m['files']
    check(db['name'] == 'database.json' and db['bytes'] > 0)
    check(fingerprint(backup / 'database.json') == (db['bytes'], db['sha256']))
    # Only verify the config checksum. Never copy or interpret the config.
    if m.get('environmentSha256'):
        check(fingerprint(backup/'environment.env')[1] == m['environmentSha256'])
    STAGE = 'capacity'
    heap = max(192, 96 + db['bytes'] * 6 // MB)
    check(heap < 2048 and measure_memory() >= heap + 192)
    STAGE = 'materials'
    expected = {}
    for r in m.get('materialFiles', []):
        check(re.fullmatch(r'[0-9a-f]{64}/[0-9a-f]{64}/[0-9a-f]{64}\.json',r['name']))
        check(r['name'].endswith('/'+r['sha256']+'.json') and r['name'] not in expected)
        expected[r['name']] = (r['bytes'], r['sha256'])
    media = backup/'material-files'
    check((inventory(media) if media.exists() else {}) == expected)
    STAGE = 'creative'
    creative = backup/'creative-files'
    check(bool(m.get('creativeFiles')) == creative.exists())
    authored = inventory(creative) if creative.exists() else {}
    sources = {'database.json':(db['bytes'],db['sha256'])}
    for prefix, entries in [('creative-files', authored), ('material-files', expected)]:
        sources.update({prefix+'/'+k: v for k,v in entries.items()})
    STAGE = 'capacity'
    disk = shutil.disk_usage(scratch)
    check(disk.free - 4*sum(size for size,_ in sources.values()) > max(1536*MB,disk.total//10))
    print('manifest-and-capacity-ok', flush=True)
    STAGE = 'copy'
    node = shutil.which('node')
    check(node is not None)
    help_text = subprocess.check_output([node, '--help'], text=True)
    flag = '--permission' if '--permission ' in help_text else '--experimental-permission'
    check(flag in help_text)
    with tempfile.TemporaryDirectory(prefix='isolated-', dir=scratch) as tmp:
        dest = Path(tmp)
        for name in sources:
            src, out = backup/name, dest/name
            out.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with regular(src).open('rb') as reader, out.open('xb') as writer:
                shutil.copyfileobj(reader, writer, length=MB)
            out.chmod(0o400)
            check(not src.samefile(out))
        check(inventory(dest) == sources)
        print('independent-copy-ok', flush=True)
        results = []
        for mode in ['daily','release']:
            STAGE = mode
            check(measure_memory() >= heap+192)
            with tempfile.TemporaryDirectory(prefix='validation-', dir=scratch) as store:
                work = Path(store)
                cmd = [node,flag,f'--max-old-space-size={heap}','--allow-fs-read='+str(HERE),
                       '--allow-fs-read='+str(dest),'--allow-fs-read='+store,'--allow-fs-write='+store,
                       '--require',str(HERE/'offline.cjs'),str(HERE/'exercise.cjs'),mode,store]
                proc = subprocess.run(cmd,cwd=dest,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,timeout=120,env={'HOME':store,'TZ':'UTC'})
                check(proc.returncode == 0)
                restored = folder(work/'recovered')
                check(inventory(restored) == sources)
                print(mode+'-roundtrip-ok', flush=True)
                STAGE = 'read' if mode == 'daily' else 'restart'
                check(measure_memory() >= heap + 160)
                # Restrict Node to an isolated copy and read-only application modules.
                command = [node, flag, f'--max-old-space-size={heap}']
                for allow in [restored, HERE, root/'lib', root/'public', root/'package.json', deps]:
                    command.append('--allow-fs-read='+str(allow))
                command.extend(['--require',str(HERE/'offline.cjs'),str(HERE/'read-restored.cjs'),str(root),str(at)])
                proc = subprocess.run(command, cwd=restored, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                      stderr=subprocess.DEVNULL, timeout=180,
                                      env={'STUDYBRIDGE_DB':'local','LOCAL_DB_FILE':str(restored/'database.json'),
                                           'NODE_PATH':str(deps),'TZ':'UTC','HOME':str(restored)})
                check(proc.returncode == 0)
                result = json.loads(proc.stdout)
                check(re.fullmatch('[0-9a-f]{64}',result['digest']))
                check(all(type(n) is int and n>=0 for n in result['counts'].values()))
                check(result['counts']['users']>0)
                results.append(result)
            check(not work.exists())
        STAGE = 'compare'
        check(results[0] == results[1])
        check(inventory(dest) == sources and fingerprint(manifest) == stamp)
        check(all(fingerprint(backup/k) == fp for k,fp in sources.items()))
        print('two-independent-reads-and-hashes-ok', flush=True)
    STAGE = 'cleanup'
    check(not dest.exists())
    print('isolated-copy-removed', flush=True)
    return dict(result=results[0],duration=round(time.monotonic()-started,2),config=bool(m.get('environmentSha256')),
                backupId=backup.name, release=TARGET, createdAt=m['createdAt'],sha256=stamp[1])


def main():
    global STAGE
    os.umask(0o077)
    root = folder(Path.home()/'school-helper')
    check(head(root) == TARGET)
    vault = folder(Path.home()/'studybridge-release-backups')
    candidates = [d for d in vault.glob('release-'+TARGET[:12]+'-*') if (d/'manifest.json').is_file()]
    check(len(candidates) == 1)
    check(os.stat(HERE).st_mode & 0o077 == 0)
    report = run(candidates[0],root,HERE,folder(root/'node_modules'))
    STAGE = 'receipt'
    check(head(root) == TARGET)
    # Only a private aggregate receipt survives. No records, keys or customer filenames.
    with tempfile.NamedTemporaryFile(mode='w', dir=Path.home(), prefix='.sb-drill-02a-',suffix='.json',delete=False) as f:
        json.dump(report,f)
    STAGE = 'business-checks'
    result = report['result']
    check(not any(result['issues'].values()))
    print('data-checks-ok')
    STAGE = 'sample-coverage'
    check(report['config'])
    check(all(result['counts'][k] > 0 for k in ('users','courses','messages','documents','notes','office','billing','usage','attachments')))
    print('required-samples-ok')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('hold-'+STAGE)
        raise SystemExit(1)
