"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: turn } = require("node:timers/promises");
const { createStudyJobs } = require("../lib/study-jobs");
const { StudyBridgeDatabase } = require("../lib/database");
const { createServiceHealth } = require("../lib/service-health");

function fixture(t, extra = {}) {
  let now = 0, reads = 0;
  const job = {
    id: "test-private-task", userId: "private-user", courseId: "course", conversationId: "default",
    status: "running", revision: 3, questions: [{ id: "q1", number: "1", parts: ["a"] }],
    batches: [{ id: "b1", allIds: ["q1"], questionIds: [], status: "done", results: ["private-reference"] }]
  };
  const answer = { id: "q1", number: "1", parts: [{ id: "a", text: "Reviewed answer", status: "done", sources: [] }] };
  const db = {
    pendingStudyJobs: async () => job.status === "running" ? [structuredClone(job)] : [],
    getStudyJob: async () => structuredClone(job), getCourse: async () => true, getConversation: async () => true,
    updateStudyJob: async (u, c, id, change) => {
      const next = change(structuredClone(job));
      if (next) Object.assign(job, next, { revision: job.revision + 1 });
      return structuredClone(job);
    },
    readMaterial: async () => ({ answers: [answer] })
  };
  const warnings = t.mock.method(console, "warn", () => {});
  const finalize = t.mock.fn();
  const worker = createStudyJobs({ db, now: () => now, tickMs: 60000, finalize, ...extra });
  t.after(() => worker.stop());
  const health = createServiceHealth({ db, workers: () => ({ study: worker.health() }), probe: async () => ({ ok: true }) });
  return {
    db, job, worker, health, warnings, finalize, advance(ms) { now += ms; },
    async start() { worker.start(); await turn(); },
    failRead(fn) { db.readMaterial = async () => { reads++; return fn(); }; },
    reads: () => reads
  };
}

test("missing results back off to one probe per minute and never publish a false completion", async t => {
  const f = fixture(t);
  f.failRead(() => null);
  await f.start();
  for (const [index, delay] of [1, 2, 4, 8, 16, 32, 60, 60].entries()) {
    f.advance(delay * 1000 - 1);
    await f.worker.tick();
    assert.equal(f.reads(), index + 1);
    f.advance(1);
    await f.worker.tick();
    assert.equal(f.reads(), index + 2);
  }
  assert.equal(f.job.revision, 3);
  assert.equal(f.finalize.mock.callCount(), 0);
  assert.equal((await f.health()).workers.study.status, "ok");
  const logs = f.warnings.mock.calls.map(c => c.arguments);
  assert.equal(logs.length, 4);
  assert.equal(logs[0][1].reason, "missing");
  assert.doesNotMatch(JSON.stringify(logs), /private/);
  await f.worker.cancel(f.job);
  f.advance(61000);
  await f.worker.tick();
  assert.equal(f.reads(), 9);
  assert.equal(f.job.status, "canceled");
});

test("empty, incomplete and inconsistent saved answers cannot settle a job", async t => {
  const f = fixture(t);
  const read = f.db.readMaterial;
  for (const value of [{}, { answers: [] }, { answers: [{ id: "q1", parts: [] }] },
    { answers: [{ id: "q1", parts: [{ id: "b", status: "done", text: "Wrong part", sources: [] }] }] }]) {
    f.failRead(() => value);
    await f.worker.tick();
    f.advance(60000);
  }
  f.job.batches[0].results = [];
  await f.worker.tick();
  assert.equal(f.finalize.mock.callCount(), 0);
  assert.equal(f.job.status, "running");
  f.job.batches[0].results = ["fixed"];
  f.db.readMaterial = read;
  f.advance(60000);
  await f.worker.tick();
  assert.equal(f.finalize.mock.callCount(), 1);
  assert.equal(f.job.status, "completed");
});

test("a corrupt material stays local, shared read and queue failures fail readiness until recovery", async t => {
  const f = fixture(t);
  const db = new StudyBridgeDatabase();
  const read = f.db.readMaterial, pending = f.db.pendingStudyJobs;
  db.dynamo = { get: async () => ({ count: 1, revision: "r" }), query: async () => [] };
  f.db.readMaterial = db.readMaterial.bind(db);
  await f.start();
  assert.equal((await f.health()).workers.study.status, "ok");
  assert.equal(f.warnings.mock.calls[0].arguments[1].reason, "corrupt");
  const fail = async () => { throw new Error("private database unavailable"); };
  db.dynamo.query = fail;
  f.advance(1000);
  await f.worker.tick();
  await f.worker.tick();
  assert.equal((await f.health()).ok, false, "skipped probes do not clear shared failures");
  f.db.pendingStudyJobs = fail;
  await assert.rejects(f.worker.tick(), /database unavailable/);
  const status = await f.health();
  assert.equal(status.workers.study.status, "failed");
  assert.doesNotMatch(JSON.stringify([status, f.warnings.mock.calls.map(c => c.arguments)]), /private/);
  assert.equal(f.finalize.mock.callCount(), 0);
  f.db.pendingStudyJobs = pending;
  f.db.readMaterial = read;
  f.advance(2000);
  await f.worker.tick();
  assert.equal((await f.health()).ok, true);
  assert.equal(f.job.status, "completed");
});

test("dispatch write failure returns the owned slot and fails the worker", async t => {
  const f = fixture(t);
  f.job.batches.push({ id: "b2", status: "pending", dependencies: [] });
  const slots = [];
  f.db.studySlot = async (slot, token, expires) => { slots.push({ slot, token, expires }); return true; };
  f.db.updateStudyJob = async () => { throw Error("write unavailable"); };
  await f.start();
  assert.equal((await f.health()).ok, false);
  assert.equal(slots.length, 2);
  assert.deepEqual(slots[1], { ...slots[0], expires: 0 });
});

test("a failed deferral write cannot be hidden by the next successful scan", async t => {
  const f = fixture(t, { loadSources: async () => [] });
  f.job.batches.push({ id: "b2", status: "pending", dependencies: [], attempts: 0, questionIds: ["q2"] });
  f.db.studySlot = async () => true;
  const update = f.db.updateStudyJob;
  f.db.updateStudyJob = async (...args) => {
    if (f.job.batches[1].status === "running") throw Error("write unavailable");
    return update(...args);
  };
  f.db.readMaterial = async (user, course, ref) => ref.startsWith("STUDYPLAN") ? { sourceRevisions: [] } : null;
  await f.start();
  await f.worker.tick();
  assert.equal(f.job.batches[1].status, "running");
  assert.equal((await f.health()).workers.study.status, "failed");
  assert.equal(f.finalize.mock.callCount(), 0);
});
