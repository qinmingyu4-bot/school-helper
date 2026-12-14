'use strict';
// A fresh permission-limited process for each phase. Nothing here starts the app.
process.umask(0o077);
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {fileEnvironment, backupRelease} = require('./scripts/release-backup');
const {preflight, restore, verify} = require('./lib/local-backup');
const {verifyBetaRestore} = require('./lib/verify-beta-restore');

function refuse() { throw Error('hold'); }
for (const name of ['net','http','https','tls','http2','dgram']) {
  const module = require('node:' + name);
  for (const k of ['connect','createConnection','request','get','createServer','createSocket']) {
    if (module[k]) module[k] = refuse;
  }
}
require('node:net').Socket.prototype.connect = refuse;
require('node:net').Server.prototype.listen = refuse;
global.fetch = global.WebSocket = refuse;
const check = condition => { if (!condition) refuse(); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sha = s => /^[0-9a-f]{40}$/.test(s);

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const {phase, root, settings, database, snapshot, isolated, available, previousCommit, targetCommit} = JSON.parse(text);
  check(process.permission && !process.permission.has('child') && !process.permission.has('worker'));
  if (phase === 'settings') {
    const env = fileEnvironment(await fs.readFile(path.join(root,'.env'),'utf8'),settings);
    check((env.STUDYBRIDGE_DB || 'local') === 'local' && env.STUDYBRIDGE_PRIVATE_BETA !== 'true');
    const port = Number(env.PORT || 3000);
    check(Number.isInteger(port) && port > 0 && port <= 65535);
    return {port, database:path.resolve(root,env.LOCAL_DB_FILE || '.data/studybridge.json')};
  }
  check(sha(previousCommit) && sha(targetCommit) && previousCommit !== targetCommit);
  if (phase === 'capture') {
    check(!process.permission.has('fs.write', database) && !process.permission.has('fs.write',path.join(root,'.env')));
    const initial = await preflight(database, snapshot);
    const rows = Object.values(initial).flat();
    const dbBytes = (await fs.lstat(database)).size;
    const largest = initial.materialFiles.reduce((n,r) => Math.max(n,r.bytes),0);
    check(7 * dbBytes + 4 * largest < 460 * 1024 ** 2);
    const requiredMemory = 256 * 1024 ** 2 + Math.max(192 * 1024 ** 2,12 * dbBytes + 5 * largest);
    check(available > requiredMemory);
    const disk = await fs.statfs(snapshot);
    const required = rows.reduce((n,r) => n + r.bytes + 16384, dbBytes + 16 * 1024 ** 2);
    check(disk.bavail * disk.bsize > 4 * required + Math.max(1536 * 1024 ** 2, disk.blocks * disk.bsize / 10));
    if (disk.files > 0) check(disk.ffree > rows.length * 12 + 2048);
    // Pass only local settings, never PM2 secrets or the server's process.env.
    const env = {STUDYBRIDGE_DB:'local', LOCAL_DB_FILE:database, PORT:settings.port};
    const m = await backupRelease({root, directory:snapshot, env, previousCommit, targetCommit});
    check(m.mode === 'local' && m.snapshotVersion === 2 && m.port === settings.port && m.databaseFile === database);
    const after = await preflight(database, snapshot);
    check(isDeepStrictEqual(initial,after));
    for (const key of Object.keys(initial)) check(isDeepStrictEqual(initial[key],m[key]));
    const db = JSON.parse(await fs.readFile(database,'utf8'));
    check(Object.keys(db.users).length && m.files[0].sha256 === hash(JSON.stringify(db)));
    check(m.environmentSha256 === hash(await fs.readFile(path.join(root,'.env'))));
    return {manifest:hash(await fs.readFile(path.join(snapshot,'manifest.json'))), createdAt:m.createdAt, requiredMemory};
  }
  check(!process.permission.has('fs.write',snapshot));
  if (phase === 'restore') return restore(snapshot,isolated);
  check(phase === 'audit' && !process.permission.has('fs.write',isolated));
  const source = await verify(snapshot);
  const coverage = await verifyBetaRestore(source,isolated);
  const manifest = await fs.readFile(path.join(snapshot,'manifest.json'));
  const m = JSON.parse(manifest);
  check(m.previousCommit === previousCommit && m.targetCommit === targetCommit && m.environmentSha256);
  return {coverage,manifest:hash(manifest)};
}

main().then(result => process.stdout.write(JSON.stringify(result))).catch(() => { process.exitCode = 1; });
