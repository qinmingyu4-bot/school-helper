"""Read a running production instance and retain a verified, private recovery batch."""
import datetime
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
PREVIOUS = '96ee45aeee861f63a7f5394480d5520ab17c7901'
REQUIRED = {'users','courses','messages','notes','attachments','materials','usage','billing'}
SAMPLES = REQUIRED | {'creative','imports','membership'}
MB = 1024 ** 2
STEP = 'setup'


def check(ok):
    if not ok:
        raise ValueError('hold')


def stage(name):
    global STEP
    STEP = name
    print('prod-stage-' + name, flush=True)


def folder(p, private=False):
    check(p.is_dir() and p == p.resolve(strict=True) and '*' not in str(p) and ',' not in str(p))
    if private:
        check(p.stat().st_uid == os.getuid() and p.stat().st_mode & 0o077 == 0)
    return p


def file_stat(p):
    s = p.lstat()
    check(p == p.resolve(strict=True) and p.is_file() and s.st_nlink == 1 and s.st_size > 0)
    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def signature(p):
    stamp = file_stat(p)
    digest = hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda: f.read(MB), b''):
            digest.update(chunk)
    check(stamp == file_stat(p))
    return stamp, digest.hexdigest()


def run(cmd, **kw):
    return subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=15, **kw)


def live(root):
    git = ['git', '--no-optional-locks', '-C', str(root)]
    check(run(git + ['rev-parse','HEAD']).decode().strip() == PREVIOUS)
    check(not run(git + ['status','--porcelain','--untracked-files=no']))
    check(json.loads((root/'package.json').read_bytes())['version'] == '1.40.2')
    # Do not ask PM2 to launch a daemon if it is not already serving this user.
    pm = folder(Path.home()/'.pm2')
    daemon = int((pm/'pm2.pid').read_text().strip())
    check(daemon > 1 and (pm/'rpc.sock').is_socket() and Path('/proc',str(daemon)).stat().st_uid == os.getuid())
    apps = json.loads(run(['pm2','jlist']))
    app, = [a for a in apps if a.get('name') == 'studybridge']
    info = app['pm2_env']
    check(info['status'] == 'online' and Path(info['pm_cwd']) == root and app['pid'] > 1)
    check(Path('/proc',str(app['pid']),'cwd').resolve(strict=True) == root)
    env = {**info, **(info.get('env') or {})}
    keys = ['PORT','STUDYBRIDGE_DB','LOCAL_DB_FILE','STUDYBRIDGE_PRIVATE_BETA']
    settings = {k:env[k] for k in keys if k in env}
    return (app['pid'], info['pm_uptime'], info['restart_time'], settings)


def served(root, port):
    for uri in ['/api/health','/app.js']:
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
        try:
            conn.request('GET',uri,headers={'Accept-Encoding':'identity'})
            res = conn.getresponse()
            check(res.status == 200)
            if uri == '/api/health':
                data = json.loads(res.read(65536))
                check(data['ok'] is True and data['db'] == 'local')
                check(data['schedulePush']['configured'] and data['schedulePush']['workerEnabled'])
            else:
                expected = (root/'public/app.js').read_bytes()
                check(res.read(len(expected)+1) == expected)
        finally:
            conn.close()


def memory():
    return int(re.search(r'MemAvailable:\s+(\d+)', Path('/proc/meminfo').read_text())[1]) * 1024


def worker(phase, target, reads, writes=(), **params):
    node = shutil.which('node')
    help_text = run([node,'--help']).decode()
    flag = '--permission' if '--permission ' in help_text else '--experimental-permission'
    check(flag in help_text)
    cmd = [node,flag,'--max-old-space-size=512','--allow-fs-read='+str(HERE)]
    for path in reads:
        cmd.append('--allow-fs-read='+str(path))
    for path in writes:
        cmd.append('--allow-fs-write='+str(path))
    cmd.append(str(HERE/'check.cjs'))
    data = dict(phase=phase, previousCommit=PREVIOUS, targetCommit=target, **params)
    proc = subprocess.run(cmd, env={}, cwd=HERE, input=json.dumps(data,default=str).encode(),
                          timeout=205, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
    check(len(proc.stdout) < 4096)
    return json.loads(proc.stdout)


def main():
    os.umask(0o077)
    folder(HERE,True)
    target = (HERE/'target.txt').read_text().strip()
    check(re.fullmatch('[0-9a-f]{40}',target) and target != PREVIOUS)
    stage('baseline')
    root = folder(Path.home()/'school-helper')
    vault = folder(Path.home()/'studybridge-release-backups',True)
    check(vault.stat().st_dev == HERE.stat().st_dev)
    service = live(root)
    config = root/'.env'
    check(file_stat(config)[2] < MB)
    config_stamp = signature(config)
    settings = worker('settings',target,[config],root=root,settings=service[-1])
    database = Path(settings['database'])
    data = folder(database.parent)
    for private in [HERE,vault]:
        for source in [root,data]:
            check(source != private and source not in private.parents and private not in source.parents)
    served(root,settings['port'])
    stage('capacity')
    size = file_stat(database)[2]
    check(7*size < 460*MB and memory() > 256*MB + max(192*MB,12*size))
    disk = shutil.disk_usage(vault)
    check(disk.free > 4*size + max(1536*MB,disk.total//10))
    # This sandbox is exclusively ours. Sending a signal or failing a gate
    # leaves no published partial batch. The SSH EXIT trap removes the scratch tree.
    batch = HERE/'batch'
    batch.mkdir(mode=0o700)
    snapshot = batch/'snapshot'
    snapshot.mkdir(mode=0o700)
    stage('capture')
    start = signature(database)
    result = worker('capture',target,[root,data,snapshot],[snapshot],root=root,settings=settings,
                    database=database,snapshot=snapshot,available=memory())
    stage('consistency')
    check(signature(database) == start and signature(config) == config_stamp)
    check(live(root) == service)
    manifest = snapshot/'manifest.json'
    check(result['manifest'] == signature(manifest)[1])
    check(signature(snapshot/'environment.env')[1] == config_stamp[1])
    check(re.fullmatch('[0-9TZ.:+-]{20,35}',result['createdAt']))
    # Only the capture window is a consistency window. Legitimate writes
    # during the independent offline drill belong to the next backup.
    stage('restore')
    check(memory() > result['requiredMemory'])
    with tempfile.TemporaryDirectory(prefix='restore-',dir=HERE) as space:
        store = Path(space)
        isolated = store/'isolated'
        started = time.monotonic()
        worker('restore',target,[snapshot,store],[store],snapshot=snapshot,isolated=isolated)
        elapsed = round(1000*(time.monotonic()-started))
        stage('audit')
        reports = []
        for _ in range(2):
            check(memory() > result['requiredMemory'])
            reports.append(worker('audit',target,[snapshot,isolated],snapshot=snapshot,isolated=isolated))
        check(reports[0] == reports[1] and reports[0]['manifest'] == result['manifest'])
        coverage = reports[0]['coverage']
        check(set(coverage) == SAMPLES and all(type(v) is bool for v in coverage.values()))
        check(all(coverage[k] for k in REQUIRED))
    stage('seal')
    check(not store.exists() and signature(manifest)[1] == result['manifest'])
    check(live(root) == service and signature(config) == config_stamp)
    served(root,settings['port'])
    receipt = dict(previous=PREVIOUS, target=target, restoreMs=elapsed, coverage=coverage,
                   verifiedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(), **result)
    with (batch/'receipt.json').open('x') as f:
        json.dump(receipt,f)
        f.flush()
        os.fsync(f.fileno())
    check(json.loads((batch/'receipt.json').read_text()) == receipt)
    # Reserve a unique private directory, then publish by a same-volume rename.
    final = Path(tempfile.mkdtemp(prefix='preflight-'+target[:12]+'-',dir=vault))
    try:
        batch.rename(final/'verified')
    except BaseException:
        final.rmdir()
        raise
    print('prod-batch-' + final.name)
    print('prod-cut-' + result['createdAt'])
    print('prod-restore-ms-' + str(elapsed))
    for key in sorted(coverage):
        print('prod-sample-'+key+('-covered' if coverage[key] else '-none'))
    print('prod-backup-verified-and-sealed')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('prod-hold-'+STEP,flush=True)
        raise SystemExit(1)
