"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyJobs } = require("../lib/study-jobs");
const { dispatchOrder } = require("../lib/study-dispatch");

const queued = (userId, n) => ({ id: "j" + n, userId, courseId: "course-" + n,
  conversationId: "default", status: "queued", createdAt: new Date(n * 1000).toISOString(),
  lastDispatch: 0, planningAttempts: 0, batches: [] });
const order = jobs => dispatchOrder(jobs, { waiting: job => job.blocked }, 30000).map(j => j.id);

test("a continuing batch cannot be overtaken indefinitely by newly arrived sets", () => {
  const bob = { ...queued("b", 1), status: "running", lastDispatch: 2000,
    batches: [{ status: "pending", dependencies: [] }] };
  for (let n = 3; n < 15; n += 2) {
    assert.equal(order([queued("a", n), queued("a", n + 1), bob])[0], bob.id);
  }
  const recent = { ...queued("a", 2), lastDispatch: 8000 };
  assert.deepEqual(order([queued("a", 1), recent, queued("b", 3)]), ["j3", "j1", "j2"]);
});

test("live leases count, expired ones recover, and blocked work consumes no turn", () => {
  const plan = { ...queued("a", 1), status: "planning", leaseUntil: 31000 };
  const running = { ...queued("a", 1), status: "running", batches: [
    { status: "running", leaseUntil: 31000 }, { status: "pending", dependencies: [] }] };
  const rest = [queued("a", 2), queued("b", 3)];
  assert.deepEqual(order([plan, ...rest]), ["j1", "j3", "j2"]);
  assert.deepEqual(order([running, ...rest]), ["j3", "j1", "j2"]);
  assert.deepEqual(order([{ ...plan, leaseUntil: 10000 }, ...rest]), ["j1", "j3", "j2"]);
  assert.deepEqual(order([{ ...queued("a", 1), blocked: true }, ...rest]), ["j1", "j2", "j3"]);
});

async function fixture(t, items, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-dispatch-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const started = [];
  const jobs = createStudyJobs({ db, ...options, observe(job, work) {
    // Hold a new claim before any provider call. Keep real authorization,
    // settlement, slot limits and revision checks in the polling loop.
    if (job.status === "planning" && job.planToken && !started.includes(job.id)) { started.push(job.id); return; }
    return work();
  } });
  t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  for (const item of items) {
    await db.createCourse({ userId: item.userId, id: item.courseId, name: "Example" });
    await db.saveStudyJob(item);
  }
  return { db, jobs, started };
}

test("two slots serve distinct waiting owners even when one submitted two courses first", async t => {
  const { jobs, started } = await fixture(t, [queued("a", 1), queued("a", 2), queued("b", 3)]);
  await jobs.tick();
  assert.deepEqual(started, ["j1", "j3"]);
  assert.equal((await jobs.get("a", "course-2", "j2")).status, "queued");
});

test("a single owner can still fill both slots but cannot take a third", async t => {
  const { jobs, started } = await fixture(t, [1, 2, 3].map(n => queued("a", n)));
  await jobs.tick();
  assert.deepEqual(started, ["j1", "j2"]);
});

test("plans becoming dispatchable during a poll cannot jump the existing queue", async t => {
  const plans = [1, 2].map(n => ({ ...queued("a", n), status: "planning", leaseUntil: Date.now() + 30000 }));
  const { db, jobs, started } = await fixture(t, [...plans, queued("b", 3)]);
  const snapshot = db.pendingStudyJobs.bind(db);
  db.pendingStudyJobs = async () => {
    const pending = await snapshot();
    // Both planners become retryable after the snapshot but before their re-read.
    for (const plan of plans) await db.updateStudyJob("a", plan.courseId, plan.id, current => ({
      ...current, status: "queued", leaseUntil: 0
    }));
    return pending;
  };
  await jobs.tick();
  assert.deepEqual(started, ["j3"]);
  db.pendingStudyJobs = snapshot;
  await jobs.tick();
  assert.deepEqual(started, ["j3", "j1"]);
});

for (const afterWrite of [false, true]) {
  test("settlement failure " + (afterWrite ? "after" : "before") + " saving a reply isolates retries", async t => {
    const ref = "STUDYRESULT#j1#b1";
    const item = { ...queued("a", 1), status: "running", assistantId: "reply-1",
      questions: [{ id: "q1", number: "1", parts: ["answer"] }],
      batches: [{ id: "b1", status: "done", allIds: ["q1"], questionIds: [], results: [ref] }] };
    let now = 0, writes = 0, reported = 0;
    const { db, jobs, started } = await fixture(t, [item, queued("b", 2)], {
      now: () => now, reportOutcome() { reported++; },
      async finalize(job, content) {
        writes++;
        if (writes < 3 && !afterWrite) throw new Error("simulated offline write");
        await db.saveStudyMessage({ userId: job.userId, courseId: job.courseId, conversationId: "default",
          id: job.assistantId, role: "assistant", studyJobId: job.id, content, createdAt: job.createdAt }, { jobGuard: job });
      }
    });
    const update = db.updateStudyJob.bind(db);
    db.updateStudyJob = async (...args) => {
      if (afterWrite && args[2] === item.id && writes < 3) throw new Error("simulated status write failure");
      return update(...args);
    };
    await db.writeMaterial("a", item.courseId, ref, { answers: [{ id: "q1", number: "1", parts: [
      { id: "answer", status: "done", text: "Previously reviewed", sources: [] }] }] });
    const read = () => jobs.get("a", item.courseId, item.id);
    for (const [time, count] of [[0, 1], [999, 1], [1000, 2], [2999, 2]]) {
      now = time;
      await jobs.tick();
      assert.equal(writes, count);
      assert.deepEqual(started, ["j2"]);
      assert.deepEqual((await read()).batches, item.batches);
      assert.equal((await read()).status, "running");
      assert.ok(jobs.health().lastFailure);
      assert.equal(reported, 0);
    }
    now = 3000;
    await jobs.tick();
    await jobs.tick();
    assert.equal((await read()).status, "completed");
    assert.equal(writes, 3);
    assert.equal(reported, 1);
    const replies = await db.listMessages("a", item.courseId, 10, "default");
    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /Previously reviewed/);
    assert.ok(jobs.health().lastSuccess);
  });
}

test("a queue-wide read failure still rejects the poll and alarms", async t => {
  const { db, jobs } = await fixture(t, []);
  db.pendingStudyJobs = async () => { throw new Error("queue offline"); };
  await assert.rejects(jobs.tick(), /queue offline/);
  assert.ok(jobs.health().lastFailure);
});
