"use strict";
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { LocalStore } = require("../lib/local-store");
const { createServiceDrain } = require("../lib/service-drain");
const { StudyBridgeDatabase } = require("../lib/database");

const narrow = { batch: true, tables: ["users"] };
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-queue-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LocalStore(path.join(dir, "db.json"));
  await store.write(s => { s.users.a = { n: 0 }; s.other = { untouched: true }; });
  const save = store.save.bind(store), saves = [];
  store.save = async s => { saves.push(s.users.a.n); await save(s); };
  return { store, saves, disk: async () => JSON.parse(await fs.readFile(store.file, "utf8")) };
}

test("concurrent writes share at most eight slots, preserving order, caller context and restart state", async t => {
  const { store, saves, disk } = await fixture(t);
  const scope = new AsyncLocalStorage();
  const order = Array.from({ length: 33 }, (_, i) => i + 1);
  const results = await Promise.all(order.map(id => scope.run(id, () =>
    store.write(s => { assert.equal(scope.getStore(), id); return ++s.users.a.n; }, narrow))));
  assert.deepEqual(results, order);
  assert.deepEqual(saves, [8,16,24,32,33]);
  assert.equal((await disk()).users.a.n, 33);
  assert.equal((await disk()).other.untouched, true);
  assert.equal(store.writing, 0);
});

test("a dependent no-op and a conflict cannot settle on a draft before persistence", async t => {
  const { store, disk } = await fixture(t);
  const gate = Promise.withResolvers(), start = Promise.withResolvers();
  const save = store.save;
  store.save = async state => { start.resolve(); await gate.promise; return save(state); };
  const results = [];
  const pending = [
    store.write(s => ++s.users.a.n, narrow),
    store.write(s => s.users.a.n, { ...narrow, skipSave: () => true }),
    store.write(s => { if (s.users.a.n) throw Error("stale version"); }, narrow)
  ].map(p => p.then(value => results.push(value), error => results.push(error.message)));
  await start.promise;
  try {
    await turn();
    assert.equal(await store.read(s => s.users.a.n), 0);
    assert.equal((await disk()).users.a.n, 0);
    assert.deepEqual(results, []);
    assert.throws(() => { store.file = store.file + ".other"; }, /active/);
  } finally { gate.resolve(); await Promise.all(pending); }
  assert.deepEqual(results.sort(), [1,1,"stale version"]);
});

test("a failed or abandoned mutator stays isolated and no-op groups do not touch disk", async t => {
  const { store, disk, saves } = await fixture(t);
  const results = await Promise.allSettled([
    store.write(s => ++s.users.a.n, narrow),
    store.write(s => { s.users.a.n = 51; throw Error("aborted"); }, narrow),
    store.write(s => { s.users.a.n = 98; }, { ...narrow, skipSave: () => true }),
    store.write(s => ++s.users.a.n, narrow)
  ]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled","rejected","fulfilled","fulfilled"]);
  assert.equal(results[1].reason.message, "aborted");
  assert.equal(results[3].value, 2);
  await Promise.all([1,2].map(() => store.write(s => ++s.users.a.n, { ...narrow, skipSave: () => true })));
  await assert.rejects(store.write(async s => { s.users.a.n = 999; }, narrow), /synchronous/);
  assert.equal((await disk()).users.a.n, 2);
  assert.deepEqual(saves, [2]);
});

test("a shared disk failure rejects the group, fails drain and leaves the next write usable", async t => {
  const { store, disk } = await fixture(t);
  const save = store.save, gate = Promise.withResolvers(), start = Promise.withResolvers();
  store.save = async () => { start.resolve(); await gate.promise; throw Error("disk full"); };
  const result = Promise.allSettled([store.write(s => ++s.users.a.n, narrow),
    store.write(s => s.users.a.n, { ...narrow, skipSave: () => true }),
    store.write(s => ++s.users.a.n, narrow)]);
  await start.promise;
  const drain = createServiceDrain();
  const stopped = drain.stop({ store, workers: [], closeStreams() {}, server: { close(done) { done(); } } });
  gate.resolve();
  await assert.rejects(stopped, /incomplete/);
  assert.deepEqual((await result).map(r => r.reason?.message), ["disk full","disk full","disk full"]);
  assert.equal(store.saveFailures, 1);
  assert.equal((await disk()).users.a.n, 0);
  store.save = save;
  assert.equal(await store.write(s => ++s.users.a.n, narrow), 1);
  assert.equal((await disk()).users.a.n, 1);
});

test("different handles, ungrouped calls and writes arriving during a save are strict barriers", async t => {
  const { store, saves, disk } = await fixture(t);
  const second = new LocalStore(store.file);
  const start = Promise.withResolvers(), gate = Promise.withResolvers(), save = store.save;
  store.save = async s => { start.resolve(); await gate.promise; return save(s); };
  const increment = s => ++s.users.a.n;
  const first = store.write(increment, narrow);
  await start.promise;
  const rest = [store.write(increment, narrow), second.write(increment, narrow),
    store.write(increment, narrow), store.write(async s => { await turn(); return increment(s); }),
    store.write(increment, narrow)];
  gate.resolve();
  assert.deepEqual(await Promise.all([first,...rest]), [1,2,3,4,5,6]);
  assert.deepEqual(saves, [1,2,4,5,6]);
  assert.equal((await disk()).users.a.n, 6);
  assert.equal(await second.read(s => s.users.a.n), 6);
});

test("plain messages and login share disk while attachment publication remains independent", async t => {
  const { store, saves, disk } = await fixture(t);
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = store;
  const base = { userId: "a", courseId: "general", conversationId: "default", role: "user", content: "q" };
  const login = tokenHash => db.createSession({ userId: "a", tokenHash });
  await Promise.all([login("first"), db.createMessage({ ...base, id: "one" }),
    db.createMessage({ ...base, id: "two", attachmentRef: "CHAT#1#two" },
      { attachments: [{ kind: "text", name: "one", text: "saved", size: 5 }] }), login("second")]);
  assert.equal(saves.length, 3);
  assert.deepEqual(Object.keys((await disk()).messages), ["one","two"]);
  assert.deepEqual(Object.keys((await disk()).sessions), ["first","second"]);
  assert.equal((await db.readMaterial("a", "general", "CHAT#1#two"))[0].text, "saved");
});
