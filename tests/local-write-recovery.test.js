"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { LocalStore } = require("../lib/local-store");
const { createServiceDrain } = require("../lib/service-drain");
const { StudyBridgeDatabase } = require("../lib/database");
const { createUsageAnalytics, dateKey } = require("../lib/usage-analytics");

async function fixture(t, writeMode = "grouped") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-local-recovery-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state.json");
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = new LocalStore(file, { writeMode });
  const connection = { id: "c", userIds: ["a", "b"] };
  await db.local.write(s => { s.classmates.c = connection; s.counter = 0; });
  const save = t.mock.method(db.local, "save");
  return { db, store: db.local, connection, file, save, disk: async () => JSON.parse(await fs.readFile(file, "utf8")) };
}
const options = { batch: true, tables: ["counter"] };
const increment = s => ++s.counter;
const child = (file, mode, script) => spawnSync(process.execPath, ["-e", script], {
  cwd: path.resolve(__dirname, ".."), timeout: 10000, encoding: "utf8",
  env: { ...process.env, LOCAL_DB_FILE: file, LOCAL_DB_WRITE_MODE: mode, STUDYBRIDGE_DB: "local" }
});

test("start in serial mode with a broken grouping module, then restart grouped without losing increments", async t => {
  const { file, disk } = await fixture(t);
  const block = `
    const Module = require("node:module"), load = Module._load;
    Module._load = function(id, ...rest) {
      if (id === "./local-write-group") throw Error("simulated grouping module failure");
      return load.call(this, id, ...rest);
    };`;
  const run = `
    const assert = require("node:assert/strict");
    const { StudyBridgeDatabase } = require("./lib/database");
    const db = new StudyBridgeDatabase(), store = db.local;
    assert.equal(store.writeMode, process.env.LOCAL_DB_WRITE_MODE);
    const mode = store.writeMode;
    process.env.LOCAL_DB_WRITE_MODE = mode === "serial" ? "grouped" : "serial";
    let saves = 0;
    const save = store.save.bind(store);
    store.save = async draft => { saves++; await save(draft); };
    Promise.all(Array.from({ length: 8 }, () => store.write(s => ++s.counter, { batch:true })))
      .then(() => assert.equal(saves, mode === "serial" ? 8 : 1));`;
  const failed = child(file, "grouped", block + run);
  assert.match(failed.stderr, /simulated grouping module failure/);
  assert.equal((await disk()).counter, 0);
  const serial = child(file, "serial", block + run);
  assert.equal(serial.status, 0, serial.stderr);
  assert.equal((await disk()).counter, 8);
  const restored = child(file, "grouped", run);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal((await disk()).counter, 16);
  assert.throws(() => new LocalStore(file, { writeMode: "serail" }), /LOCAL_DB_WRITE_MODE/);
});

for (const mode of ["serial", "grouped"]) {
  test(mode + " restart at both sides of rename preserves only committed writes", async t => {
    const { file, disk } = await fixture(t);
    for (const after of [false, true]) {
      const stopped = child(file, mode, `
        const fs = require("node:fs/promises"), rename = fs.rename;
        fs.rename = async (...args) => {
          if (${after}) await rename(...args);
          process.kill(process.pid, "SIGKILL");
        };
        const store = new (require("./lib/local-store").LocalStore)(process.env.LOCAL_DB_FILE);
        store.write(s => ++s.counter, {batch:true});
      `);
      assert.equal(stopped.signal, "SIGKILL", stopped.stderr);
      const committed = after ? 2 : 0;
      assert.equal((await disk()).counter, committed);
      const restarted = new LocalStore(file, { writeMode: "serial" });
      assert.equal(await restarted.write(increment, options), committed + 1);
      assert.equal((await disk()).counter, committed + 1);
    }
  });

  test(mode + " rename failure publishes nothing, blocks drain and never retries the failed mutation", async t => {
    const { store, file, disk } = await fixture(t, mode);
    const start = Promise.withResolvers(), gate = Promise.withResolvers();
    const rename = fs.rename;
    t.mock.method(fs, "rename", async (...args) => {
      start.resolve();
      await gate.promise;
      throw Object.assign(Error("read-only target"), { code: "EROFS" });
    }, { times: 1 });
    let calls = 0;
    const failed = store.write(s => { calls++; return ++s.counter; }, options);
    await start.promise;
    const shutdown = createServiceDrain().stop({ store, workers: [], closeStreams() {}, server: { close(done) { done(); } } });
    gate.resolve();
    await Promise.all([assert.rejects(failed, {code:"EROFS"}), assert.rejects(shutdown, /incomplete/)]);
    assert.equal(calls, 1);
    assert.equal(store.saveFailures, 1);
    assert.equal((await disk()).counter, 0);
    assert.equal(await store.read(s => s.counter), 0);
    assert.deepEqual(await fs.readdir(path.dirname(file)), ["state.json"]);
    assert.equal(fs.rename, rename);
    assert.equal(await store.write(increment, options), 1);
    assert.equal((await disk()).counter, 1);
  });

  test(mode + " plain DM retries and duplicate receipts skip saves, preserving guards and restart state", async t => {
    const { db, connection, file, save } = await fixture(t, mode);
    const send = (i, content = "ok") => db.sendDirectMessage({ chatId: "c", senderId: "a", clientId: "id-" + i, content }, { connection });
    const sent = await Promise.all([send(1), send(2), send(1)]);
    assert.equal(sent[0].id, sent[2].id);
    const ids = [sent[0].id, sent[1].id];
    const mark = () => db.markDirectMessagesRead("c", "b", ids, { connection });
    assert.deepEqual(await Promise.all([mark(), mark()]), [2,0]);
    assert.equal((await send(1)).id, ids[0]);
    await assert.rejects(send(1, "changed"), {statusCode:409});
    assert.equal(save.mock.callCount(), mode === "serial" ? 3 : 2);
    db.local = new LocalStore(file, { writeMode: mode });
    assert.equal((await db.listDirectMessages("c", Infinity)).filter(m => m.readAt).length, 2);
    await db.local.write(s => { delete s.classmates.c; });
    await assert.rejects(send(1), {statusCode:404});
    await assert.rejects(mark(), {statusCode:404});
  });

  test(mode + " usage day and first milestone have a single failure boundary", async t => {
    const { db, store, save, file, disk } = await fixture(t, mode);
    const usage = createUsageAnalytics(db);
    await usage.started();
    save.mock.resetCalls();
    const event = () => {
      const res = { headersSent: true, writableEnded: true, statusCode: 201 };
      return usage.request({ method: "POST", url: "/api/courses" }, res, () => {
        usage.identify({ id: "a" }, res);
        usage.reached("course");
      });
    };
    await Promise.all([event(), event()]);
    assert.equal(save.mock.callCount(), mode === "serial" ? 2 : 1);
    const data = await disk(), since = data.usageSteps.a.course;
    const day = dateKey(Date.parse(since));
    assert.equal(Object.values(data.usageDays).reduce((n, rows) => n + rows.a.courses, 0), 2);
    assert.ok(data.usageDays[day].a.steps.includes("course"));
    await db.usageStart("different");
    assert.equal(save.mock.callCount(), mode === "serial" ? 2 : 1);
    const warnings = t.mock.method(console, "warn", () => {});
    save.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
    await event();
    assert.equal(warnings.mock.callCount(), 1);
    assert.deepEqual(await disk(), data);
    assert.equal(store.saveFailures, 1);
    db.local = new LocalStore(file, { writeMode: mode });
    await event();
    assert.equal((await disk()).usageSteps.a.course, since);
    assert.equal(Object.values((await disk()).usageDays).reduce((n, rows) => n + rows.a.courses, 0), 3);
  });
}

test("a healthy directory cannot hide a stalled writer or a failed save before shutdown", async t => {
  const { createServiceHealth } = require("../lib/service-health");
  const { db, store, save, disk } = await fixture(t);
  const health = createServiceHealth({ db, cacheMs: 60000 });
  assert.equal((await health()).ok, true);
  const gate = Promise.withResolvers(), start = Promise.withResolvers();
  const waiting = store.write(async () => { start.resolve(); await gate.promise; }, { skipSave: () => true });
  await start.promise;
  const probing = createServiceHealth({ db, timeoutMs: 30 });
  let blocked;
  try { blocked = await probing(); }
  finally { gate.resolve(); await waiting; }
  assert.equal(blocked.database.status, "timeout");
  assert.equal((await probing()).ok, true);
  save.mock.mockImplementationOnce(async () => { throw Error("private storage path"); });
  await assert.rejects(store.write(increment, options), /private storage/);
  const result = await health();
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), /private storage/);
  await assert.rejects(createServiceDrain().stop({
    store, workers: [], closeStreams() {}, server: { close(done) { done(); } }
  }), /incomplete/);
  assert.equal((await disk()).counter, 0);
  assert.equal(await store.write(increment, options), 1);
  assert.equal((await health()).ok, true);
});

test("serial recovery refuses malformed JSON and never consumes a stale temporary file", async t => {
  const { file } = await fixture(t);
  await fs.writeFile(file, '{"counter":');
  const stale = file + "." + process.pid + ".tmp";
  await fs.writeFile(stale, '{"counter":123}');
  const store = new LocalStore(file, { writeMode: "serial" });
  await assert.rejects(store.write(increment, options), SyntaxError);
  assert.equal(await fs.readFile(file, "utf8"), '{"counter":');
  assert.equal(await fs.readFile(stale, "utf8"), '{"counter":123}');
});

test("serial and grouped handles preserve FIFO across a failed write and a stale cached read", async t => {
  const { file, store, save, disk } = await fixture(t);
  const other = new LocalStore(file, { writeMode: "serial" });
  await other.load();
  save.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
  const writes = await Promise.allSettled([
    store.write(increment, options), store.write(increment, options),
    other.write(increment, options), store.write(increment, options), other.write(increment, options)
  ]);
  assert.deepEqual(writes.map(r => r.reason?.message || r.value), ["disk full","disk full",1,2,3]);
  assert.equal(await store.read(s => s.counter), 3);
  assert.equal((await disk()).counter, 3);
});

test("a write error on the temporary file preserves the original and the next retry can commit", async t => {
  const { store, file, disk } = await fixture(t, "serial");
  const write = fs.writeFile;
  t.mock.method(fs, "writeFile", async (name, value, options) => {
    await write(name, value.slice(0, 15), options);
    throw Object.assign(Error("out of space"), { code: "ENOSPC" });
  }, { times: 1 });
  await assert.rejects(store.write(increment, options), { code: "ENOSPC" });
  assert.equal((await disk()).counter, 0);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["state.json"]);
  assert.equal(await store.write(increment, options), 1);
});

test("warm IO cache still checks another handle's blocked writer without extending probe freshness", async t => {
  const { createServiceHealth } = require("../lib/service-health");
  const { db, file } = await fixture(t);
  const handle = new LocalStore(file);
  let clock = 0, probes = 0;
  const health = createServiceHealth({ db, now: () => clock, cacheMs: 100, timeoutMs: 35,
    probe: async () => { probes++; return { ok: true }; } });
  assert.equal((await health()).ok, true);
  const start = Promise.withResolvers(), gate = Promise.withResolvers();
  const active = handle.write(async () => { start.resolve(); await gate.promise; }, { skipSave: () => true });
  await start.promise;
  clock = 90;
  try {
    const results = await Promise.all([health(), health()]);
    assert.ok(results.every(r => !r.ok && r.database.status === "timeout"));
  } finally { gate.resolve(); await active; }
  assert.equal((await health()).ok, true);
  assert.equal(probes, 1);
  clock = 101;
  assert.equal((await health()).ok, true);
  assert.equal(probes, 2);
});

test("a crash around a grouped reply rename preserves the post, reply and private notice together", async t => {
  for (const after of [false, true]) {
    const {file, disk} = await fixture(t);
    const stopped = child(file, "grouped", `
      const fs = require("node:fs/promises"), rename = fs.rename;
      const db = new (require("./lib/database").StudyBridgeDatabase)();
      fs.rename = async (...args) => {
        if (${after}) await rename(...args);
        process.kill(process.pid, "SIGKILL");
      };
      Promise.all([
        db.createCommunityPost({id:"p",userId:"alice",topic:"test"}),
        db.createCommunityReply({id:"r",userId:"bob",postId:"p",content:"answer"}),
        db.readCommunityNotification("alice","r")
      ]);
    `);
    assert.equal(stopped.signal, "SIGKILL", stopped.stderr);
    const state = await disk();
    assert.equal(state.communityPosts?.p?.userId, after ? "alice" : undefined);
    assert.equal(state.communityReplies?.r?.content, after ? "answer" : undefined);
    assert.equal(state.communityNotifications?.r?.read, after ? true : undefined);
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local = new LocalStore(file,{writeMode:"serial"});
    if (!after) {
      await db.createCommunityPost({id:"p",userId:"alice",topic:"test"});
      await db.createCommunityReply({id:"r",userId:"bob",postId:"p",content:"answer"});
    }
    await db.readCommunityNotification("alice","r");
    const page = await db.listCommunityNotifications("alice");
    assert.equal(page.notifications.length, 1);
    assert.equal(page.notifications[0].read, true);
    assert.equal((await db.listCommunityNotifications("bob")).notifications.length, 0);
  }
});
