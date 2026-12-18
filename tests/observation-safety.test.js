"use strict";
// Run with synthetic data only. This fixture has no network, process-manager,
// deployment or service control path. Nothing here is imported by the server.
const test = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { LocalStore } = require("../lib/local-store");
const files = require("../lib/material-files");
const { hydrate } = require("../scripts/material-compat");
const { backupRelease } = require("../scripts/release-backup");
const observer = require("../lib/performance-observation");
const slot = 30 * 60000;
const profile = [
  ["POST /api/auth/login", "login", "auth"],
  ["POST /api/courses/:id/chat", "chat", "firstDelta"],
  ["POST /api/schedule/manage", "schedule", "save"],
  ["PUT /api/courses/:id/notes/:id", "note", "save"]
];

// Test-only capability split. A production operator, trust boundary and approved
// thresholds are deliberately not inferred from this in-process simulation.
function exercise(t) {
  let elapsed = 0;
  t.mock.method(Date, "now", () => slot + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const ctl = observer.start({ sampleRate: 1, minutes: 95 });
  t.after(() => ctl.stop());
  const take = ctl.takeClosed;
  function read(start) {
    const summary = take(start);
    if (!summary) return null;
    const w = summary.windows.find(row => row.closed &&
      !row.loss && !row.incomplete.length && profile.every(([, family, metric]) => {
        const group = row.business[family];
        // Two is a synthetic fixture threshold only. No real evidence is accepted here.
        return group.valid >= 2 && group.metrics[metric]?.n >= 2;
      }));
    if (!w) return null;
    return { start: w.start, counts: profile.map(([, family]) => w.business[family].total) };
  }
  return {
    reader: Object.freeze({ read }),
    operator: Object.freeze({ stop: ctl.stop }),
    advance(ms) { elapsed += ms; }
  };
}

function sample(includeStage = true) {
  for (const [route, , metric] of profile) {
    const ticket = observer.begin(route);
    if (includeStage) observer.add(ticket, metric, 3);
    observer.finish(ticket, 200, 9);
  }
}

test("restricted read rehearsal excludes partial, thin, unsegmented and duplicate summaries", t => {
  const { reader, operator, advance } = exercise(t);
  assert.deepEqual(Object.keys(reader), ["read"]);
  assert.deepEqual(Object.keys(operator), ["stop"]);
  sample();
  advance(slot);
  assert.equal(reader.read(slot), null);
  sample(false); sample(false);
  advance(slot);
  assert.equal(reader.read(2 * slot), null);
  sample(); sample();
  const active = observer.begin(profile[0][0]);
  advance(slot);
  assert.equal(reader.read(3 * slot), null);
  observer.finish(active, 401, 5);
  assert.deepEqual(reader.read(3 * slot), { start: slot * 3, counts: [3, 2, 2, 2] });
  assert.equal(reader.read(3 * slot), null);
  operator.stop();
  assert.equal(reader.read(3 * slot), null);
});

test("old readers, stop handles and in-flight tickets cannot affect a new session", t => {
  const { reader, operator } = exercise(t);
  const late = observer.begin(profile[0][0]);
  operator.stop();
  const next = observer.start();
  t.after(() => next.stop());
  operator.stop();
  observer.finish(late, 200, 1);
  assert.equal(reader.read(slot), null);
  assert.deepEqual(next.snapshot().windows, []);
  assert.equal(next.reason, null);
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sb-isolated-observation-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, "app");
  await fs.mkdir(path.join(app, "lib"), { recursive: true });
  await fs.copyFile(require.resolve("../lib/material-files"), path.join(app, "lib/material-files.js"));
  const file = path.join(app, "data", "database.json");
  return { root, app, file, db: new LocalStore(file) };
}

test("emergency stop during a pending write leaves the original write and next write intact", async t => {
  const { db, file } = await fixture(t);
  const ctl = observer.start({ sampleRate: 1 });
  t.after(() => ctl.stop());
  const { request } = require("../lib/observation-hooks");
  const res = new (require("node:events").EventEmitter)();
  res.statusCode = 200;
  let unlock, entered;
  const gate = new Promise(r => { unlock = r; });
  const busy = new Promise(r => { entered = r; });
  const first = request({ method: "POST", url: "/api/schedule/manage" }, res, () =>
    db.write(async state => { entered(); await gate; state.items = [1]; }));
  await busy;
  const second = db.write(state => { state.items.push(2); });
  ctl.stop();
  unlock();
  await Promise.all([first, second]);
  res.emit("finish");
  assert.equal(ctl.snapshot(), null);
  assert.deepEqual((await new LocalStore(file).load()).items, [1, 2]);
});

test("a fresh single-writer handoff retains both updates; audit the shared-cache alternative", async t => {
  const { file, db } = await fixture(t);
  await db.write(state => { state.events = []; });
  // Deliberately exercise an unsafe alternative on an expendable copy only.
  const copy = path.join(path.dirname(file), "copy.json");
  await fs.copyFile(file, copy);
  const a = new LocalStore(copy), b = new LocalStore(copy);
  await Promise.all([a.load(), b.load()]);
  await a.write(state => { state.events.push("first"); });
  await b.write(state => { state.events.push("second"); });
  const probe = (await new LocalStore(copy).load()).events;
  t.diagnostic("shared-cache first write retained: " + probe.includes("first"));
  await db.write(state => { state.events.push("first"); });
  // The real handoff in this rehearsal waits for writes and discards stale state.
  await db.pending;
  const fresh = new LocalStore(file);
  await fresh.write(state => { state.events.push("second"); });
  assert.deepEqual((await new LocalStore(file).load()).events, ["first", "second"]);
});

test("compatible readback keeps post-backup writes; exercise legacy conversion only on a clone", async t => {
  const { root, app, file, db } = await fixture(t);
  const args = ["synthetic", "course", "CHAT#demo"];
  const payload = [{ text: "synthetic material" }];
  const ref = await files.write(file, ...args, payload);
  await db.write(state => {
    state.materials = { demo: { userId: args[0], courseId: args[1], id: args[2], file: ref } };
    state.events = ["before"];
  });
  const backup = path.join(root, "backup");
  const manifest = await backupRelease({ root: app, directory: backup, env: { LOCAL_DB_FILE: file },
    previousCommit: "a".repeat(40), targetCommit: "b".repeat(40) });
  assert.equal(manifest.materialFiles.length, 1);
  await db.write(state => { state.events.push("after"); });
  const saved = await fs.readFile(file);
  const liveCopy = await new LocalStore(file).load();
  assert.deepEqual(liveCopy.events, ["before", "after"]);
  assert.deepEqual(await files.read(file, ...args, liveCopy.materials.demo.file), payload);
  assert.deepEqual(await fs.readFile(file), saved);
  const clone = async name => {
    const dir = path.join(root, name);
    await fs.cp(path.dirname(file), dir, { recursive: true });
    return path.join(dir, "database.json");
  };
  const legacy = await clone("legacy");
  await hydrate(legacy);
  const converted = JSON.parse(await fs.readFile(legacy));
  assert.deepEqual(converted.events, liveCopy.events);
  assert.deepEqual(converted.materials.demo.value, payload);
  assert.ok(!converted.materials.demo.file);
  const invalid = await clone("invalid");
  await fs.writeFile(path.join(path.dirname(invalid), "material-files", manifest.materialFiles[0].name), "corrupt");
  await assert.rejects(hydrate(invalid), /verification failed/);
  assert.deepEqual(await fs.readFile(invalid), saved);
  assert.deepEqual(await fs.readFile(file), saved);
  const old = path.join(backup, "database.json");
  assert.deepEqual(JSON.parse(await fs.readFile(old)).events, ["before"]);
  assert.deepEqual(await files.read(old, ...args, ref), payload);
});

test("measure private snapshot cost separately from write hooks on a synthetic clock", t => {
  let elapsed = 0;
  const readClock = performance.now.bind(performance);
  t.mock.method(Date, "now", () => slot + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const control = observer.start({ sampleRate: 1, minutes: 1440 });
  t.after(() => control.stop());
  const routes = observer.templates.flatMap(path => ["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => method + " " + path));
  routes.push("study.batch", "study.plan", "study.settled", "import.worker");
  for (let i = 1; i <= 48; i++) {
    elapsed = (i - 1) * slot;
    for (const route of routes) {
      const ticket = observer.begin(route);
      if (!ticket) continue;
      // Intentionally dense stage population. No disk, network or model latency.
      for (const field of ["queue", "save", "query", "file", "provider", "headers", "jobQueue", "auth", "session", "activity", "firstDelta"]) {
        observer.add(ticket, field, 1);
      }
      observer.finish(ticket, 200, 32);
    }
    if (![1, 4, 48].includes(i)) continue;
    const times = [];
    let size, all;
    for (let j = 0; j < 7; j++) {
      const started = readClock();
      const data = all = control.snapshot();
      times.push(readClock() - started);
      assert.equal(data.windows.length, i);
      size = Buffer.byteLength(JSON.stringify(data));
    }
    times.sort((a, b) => a - b);
    t.diagnostic("dense slots=" + i + " snapshotMedianMs=" + times[3].toFixed(3) + " rawBytes=" + size);
    if (i === 48) {
      const one = [], take = control.takeClosed;
      let bytes;
      t.mock.method(control, "snapshot", () => { throw Error("owner-only path"); });
      for (let j = 0; j < 7; j++) {
        const started = readClock();
        const receipt = take(slot * (j + 1));
        one.push(readClock() - started);
        assert.deepEqual(receipt.windows, [all.windows[j]]);
        bytes = Buffer.byteLength(JSON.stringify(receipt));
      }
      one.sort((a, b) => a - b);
      t.diagnostic("single closed slot medianMs=" + one[3].toFixed(3) + " rawBytes=" + bytes);
    }
  }
});

test("a one-slot receipt never returns a partial, stale, lossy or previously consumed slot", t => {
  let elapsed = 0;
  t.mock.method(Date, "now", () => slot + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const control = observer.start({ minutes: 180, sampleRate: 1 });
  t.after(() => control.stop());
  const read = control.takeClosed;
  sample();
  assert.equal(read(slot), null);
  elapsed += slot;
  sample();
  const dropped = Array.from({ length: 129 }, () => observer.begin("study.batch"));
  dropped.forEach(ticket => observer.finish(ticket, 200, 1));
  elapsed += slot;
  sample();
  elapsed += slot;
  assert.equal(read("private"), null);
  assert.equal(read(NaN), null);
  assert.equal(read(2 * slot), null);
  const last = read(3 * slot);
  assert.equal(last.windows.length, 1);
  assert.equal(last.windows[0].start, slot * 3);
  assert.equal(read(3 * slot), null);
  assert.equal(control.snapshot().windows.length, 3);
  control.stop();
  assert.equal(read(slot), null);
});
