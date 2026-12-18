"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { tryHandoff, settled } = require("../lib/service-handoff");

test("handoff waits for workers, deferred work, writes and settlement and never stops on timeout", () => {
  const state = { users: {}, courses: {}, messages: {}, documents: {} }, local = { state, writing: false }, db = { mode: "local", local };
  let stops = 0, now = 0, running = true;
  const args = { deadline: 10, now: () => now, db, drain: { busy: false, stopping: false }, workers: [{ busy: () => running }], shutdown() { stops++; } };
  assert.equal(tryHandoff(args), false);
  running = false;
  for (const [obj, name] of [[local, "writing"], [args.drain, "busy"], [args.drain, "stopping"]]) {
    obj[name] = true;
    assert.equal(tryHandoff(args), false);
    obj[name] = false;
  }
  db.mode = "dynamodb";
  assert.equal(tryHandoff(args), false);
  db.mode = "local";
  state.aiCosts = { day: { one: { status: "pending" } } };
  assert.equal(tryHandoff(args), false);
  state.aiCosts.day.one = { status: "calculated", amountMicros: 4 };
  now = 10;
  assert.equal(tryHandoff(args), false);
  now = 0;
  assert.equal(tryHandoff({ ...args, now: () => (now += 5) }), false);
  for (const pair of [[2, 1], [NaN, 2], [0, NaN], [-Infinity, 1]]) {
    assert.equal(tryHandoff({ ...args, now: () => pair.shift() }), false);
  }
  assert.equal(tryHandoff({ ...args, workers: [{ busy() { throw Error("unavailable"); } }] }), false);
  assert.equal(tryHandoff({ ...args, workers: [{ busy() {} }] }), false);
  assert.equal(stops, 0);
  assert.equal(tryHandoff({ ...args, deadline: 20 }), true);
  assert.equal(stops, 1);
});

test("handoff blocks unsettled costs, holds and ambiguous cancellations without editing them", () => {
  const canceled = { id: "j", userId: "u", status: "canceled", planToken: "claim" };
  const receipt = { userId: "u", operationId: "j", studyToken: "claim", status: "calculated", amountMicros: 2 };
  const jobs = { j: canceled };
  assert.equal(settled({ studyJobs: jobs, studySlots: { a: { token: "claim", expiresAt: 0 } },
    aiCosts: { day: { a: receipt } } }), true);
  for (const state of [
    { aiCosts: "" }, { aiCostControl: null }, { studyJobs: [] }, { aiUsage: { u: { periods: [] } } },
    { studySlots: { a: { token: "claim", expiresAt: 1 } } },
    { studyJobs: { j: { ...canceled, batches: [{ status: "running" }] } } },
    { studyJobs: { j: { ...canceled, interruptions: ["claim"] } } },
    { studyJobs: jobs, aiCosts: { day: { a: { ...receipt, operationId: "wrong" } } } },
    { studyJobs: { j: { status: "queued" } } },
    { creativeJobs: { j: { status: "generating" } } },
    { aiUsage: { u: { periods: { x: { holds: { a: {} } } } } } },
    { aiCostControl: { x: { holds: { a: {} } } } },
    { aiCosts: { day: { a: { status: "unknown", amountMicros: 0 } } } },
    { aiCosts: { day: { a: { status: "rejected", amountMicros: 1 } } } },
    { studyJobs: { j: { id: "j", userId: "u", status: "canceled", batches: [{ status: "running", token: "t" }] } },
      aiCosts: { day: { a: { operationId: "other", studyToken: "t", status: "calculated", amountMicros: 4 } } } }
  ]) {
    const before = JSON.stringify(state);
    assert.equal(settled(state), false);
    assert.equal(JSON.stringify(state), before);
  }
});

test("writer exclusion survives atomic rename, aliases and owner crash, then a new owner can read", { timeout: 15000 }, async t => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { fork, spawnSync } = require("node:child_process");
  const { once } = require("node:events");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "handoff-"));
  const folder = path.join(root, "owner"), db = path.join(folder, "test.json");
  const alias = path.join(root, "alias");
  fs.mkdirSync(folder);
  fs.symlinkSync(folder, alias, "dir");
  const lock = "require(" + JSON.stringify(require.resolve("../lib/local-writer")) + ").acquireWriter(process.argv[1], {create:true});";
  const child = fork("-e", [lock + "process.on('message', () => {}); process.send('locked');", db],
    { silent: true, execArgv: [] });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });
  assert.equal((await once(child, "message"))[0], "locked");
  const probe = (file, extra = "") => spawnSync(process.execPath, ["-e", lock + extra, file], { encoding: "utf8", timeout: 5000 });
  const refused = file => {
    const result = probe(file);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Exclusive local writer unavailable/);
  };
  refused(db);
  fs.writeFileSync(db + ".tmp", '{"after":true}');
  fs.renameSync(db + ".tmp", db);
  refused(path.join(alias, "test.json"));
  refused(path.join(folder, "other.json"));
  assert.equal(probe(path.join(root, "separate", "other.json")).status, 0);
  child.kill("SIGKILL");
  assert.equal((await exited)[1], "SIGKILL");
  const next = probe(db, "if(!JSON.parse(require('node:fs').readFileSync(process.argv[1])).after) process.exit(2)");
  assert.equal(next.status, 0, next.stderr);
  fs.symlinkSync(db, path.join(root, "link"));
  assert.match(probe(path.join(root, "link")).stderr, /Unsafe local database path/);
  fs.linkSync(db, path.join(root, "hardlink"));
  assert.match(probe(db).stderr, /Unsafe local database path/);
});
