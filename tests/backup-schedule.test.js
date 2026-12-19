"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const snapshots = require("../lib/local-backup");

// Run only the scheduling code. Never start the server, read .env or use a real store.
const source = fsSync.readFileSync(require.resolve("../server.js"), "utf8");
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, "server backup code must be present");
  return source.slice(from, to);
}
const scheduler = new vm.Script([
  section("const localBackupDisabled =", "const legacyOpenAiModel ="),
  section("function localDatabaseFilePath()", "function autoSyncStatusClean()"),
  "({ ensure: ensureLocalDatabaseBackup, status: localBackupStatusClean, schedule: scheduleLocalDatabaseBackups })"
].join("\n"));

async function fixture(t, env = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sb-schedule-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "live.json"), dir = path.join(root, "backups");
  const state = { users: {}, courses: {}, documents: {}, messages: {} };
  const db = { mode: "local", local: { file, read: async fn => fn(state) } };
  await fs.writeFile(file, JSON.stringify(state));
  await fs.mkdir(dir);
  const io = { ...fs }, timers = [], api = {
    dailySnapshot: t.mock.fn(snapshots.dailySnapshot),
    verify: t.mock.fn(snapshots.verify)
  };
  const drain = require("../lib/service-drain").createServiceDrain();
  const clear = id => { timers[id - 1].cleared = true; };
  const context = {
    drain, clearInterval: clear, clearTimeout: clear,
    db, path, fs: io, fsSync, crypto: require("node:crypto"),
    os: { homedir: () => root }, __dirname: root,
    process: { env: { LOCAL_DB_BACKUP_RETENTION: "3", ...env } },
    require(name) { assert.equal(name, "./lib/local-backup"); return api; },
    setInterval: (run, ms) => timers.push({ run, ms }),
    setTimeout: (run, ms) => timers.push({ run, ms })
  };
  return { ...scheduler.runInNewContext(context), dir, db, api, io, timers, drain };
}

test("startup, scheduled and concurrent status calls share one snapshot and one verification", async t => {
  const { schedule, status, ensure, timers, api, drain } = await fixture(t);
  const stop = schedule();
  assert.deepEqual(timers.map(timer => timer.ms), [3000, 6 * 3600000]);
  for (const timer of timers) timer.run();
  assert.equal(drain.busy, true);
  stop();
  assert.ok(timers.every(timer => timer.cleared));
  const [first, second, latest] = await Promise.all([status(), status(), ensure()]);
  await drain.flush();
  assert.equal(drain.busy, false);
  assert.equal(first.ready, true);
  assert.equal(second.count, 1);
  assert.equal(api.dailySnapshot.mock.callCount(), 1);
  assert.equal(api.verify.mock.callCount(), 1);
  assert.deepEqual([...api.verify.mock.calls[0].arguments], [latest.filePath, true]);
  // A separate request must re-check even a very recent snapshot.
  await fs.appendFile(latest.filePath, " ");
  const changed = await status();
  assert.equal(changed.fresh, true);
  assert.equal(changed.ready, false);
  assert.equal(api.verify.mock.callCount(), 2);
});

test("a different newest snapshot appearing during verification cannot inherit ready status", async t => {
  const { dir, api, status } = await fixture(t);
  api.verify = async (file, daily) => {
    await snapshots.verify(file, daily);
    const incoming = path.join(dir, "studybridge-incomplete.json");
    await fs.writeFile(incoming, "{}");
    const earlier = new Date(Date.now() - 60000);
    await fs.utimes(file, earlier, earlier);
  };
  const result = await status();
  assert.equal(result.count, 2);
  assert.equal(result.ready, false);
});

test("a fresh legacy JSON plus materials is preserved but cannot suppress a complete backup", async t => {
  const { dir, status, api } = await fixture(t);
  const file = path.join(dir, "studybridge-legacy.json");
  await fs.writeFile(file, "{}");
  await fs.mkdir(file + ".materials");
  const earlier = new Date(Date.now() - 60000);
  await fs.utimes(file, earlier, earlier);
  const result = await status();
  assert.equal(result.ready, true);
  assert.equal(result.count, 2);
  assert.equal(api.dailySnapshot.mock.callCount(), 1);
  assert.equal(await fs.readFile(file, "utf8"), "{}");
  assert.ok((await fs.stat(file + ".materials")).isDirectory());
});

test("failed creation never purges old copies; retry removes only the expired snapshot and its companions", async t => {
  const { dir, api, status, db } = await fixture(t);
  const copies = [];
  for (let n = 0; n < 3; n++) {
    const file = path.join(dir, "studybridge-" + n + ".json");
    await snapshots.dailySnapshot(db, file);
    await fs.mkdir(file + ".materials");
    const time = new Date(Date.now() - (4 - n) * 3600000);
    await fs.utimes(file, time, time);
    copies.push(file);
  }
  await fs.writeFile(path.join(dir, "unrelated.json"), "keep");
  const before = (await fs.readdir(dir)).sort();
  api.dailySnapshot.mock.mockImplementationOnce(async () => { throw Error("simulated disk failure"); });
  assert.equal((await status()).ready, false);
  assert.deepEqual((await fs.readdir(dir)).sort(), before);
  const retried = await status();
  assert.equal(retried.ready, true);
  assert.equal(retried.count, 3);
  for (const suffix of ["", ".assets", ".materials"]) {
    await assert.rejects(fs.stat(copies[0] + suffix), { code: "ENOENT" });
    for (const file of copies.slice(1)) await fs.stat(file + suffix);
  }
  assert.equal(await fs.readFile(path.join(dir, "unrelated.json"), "utf8"), "keep");
});

test("failed deletion of the JSON leaves both companion directories intact", async t => {
  const { dir, io, status } = await fixture(t);
  for (let n = 0; n < 3; n++) {
    const file = path.join(dir, "studybridge-" + n + ".json");
    await fs.writeFile(file, "{}");
    await fs.mkdir(file + ".assets");
    await fs.mkdir(file + ".materials");
  }
  const before = await fs.readdir(dir);
  io.unlink = t.mock.fn(async () => { throw Error("simulated unlink failure"); });
  assert.equal((await status()).count, 4);
  assert.equal(io.unlink.mock.callCount(), 1);
  for (const name of before) await fs.stat(path.join(dir, name));
});

test("disabled local backups do not arm timers, create snapshots or report ready", async t => {
  const { schedule, timers, ensure, status, api } = await fixture(t, { LOCAL_DB_BACKUP_DISABLED: "true" });
  schedule();
  assert.equal(timers.length, 0);
  assert.equal(await ensure(), null);
  assert.equal((await status()).ready, false);
  assert.equal(api.dailySnapshot.mock.callCount(), 0);
});

test("invalid settings never schedule a tight loop or purge every available batch",async t=>{
  const {dir, schedule, timers, status}=await fixture(t,{
    LOCAL_DB_BACKUP_RETENTION:"invalid", LOCAL_DB_BACKUP_INTERVAL_HOURS:"invalid"
  });
  schedule();
  assert.deepEqual(timers.map(timer=>timer.ms),[3000,6*3600000]);
  const old=path.join(dir,"studybridge-legacy.json");
  await fs.writeFile(old,"{}");
  assert.equal((await status()).ready,true);
  assert.equal(await fs.readFile(old,"utf8"),"{}");
});
