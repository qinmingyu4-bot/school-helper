"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setImmediate: turn } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyJobs } = require("../lib/study-jobs");

const queued = owner => ({ id: "job-" + owner, userId: owner, courseId: "course-" + owner,
  conversationId: "default", createdAt: new Date(owner.charCodeAt(0) * 1000).toISOString(),
  status: "queued", lastDispatch: 0, planningAttempts: 0, batches: [], questions: [] });

async function fixture(t, owners = ["a"], options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-dispatch-races-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const read = (owner = "a") => db.getStudyJob(owner, "course-" + owner, "job-" + owner);
  const starts = [];
  const jobs = createStudyJobs({ db, observe(job, work) {
    // Hold new claims so tests can check both persisted slots before work starts.
    if (job.status === "planning") { starts.push(job.userId); return; }
    return work();
  }, ...options });
  t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  for (const owner of owners) {
    const job = queued(owner);
    await db.createCourse({ userId: owner, id: job.courseId, name: "Example" });
    await db.saveStudyJob(job);
  }
  return { db, jobs, read, starts };
}

test("a claim rechecks the revision after reserving a slot and gives a superseded turn back", async t => {
  const { db, jobs, read, starts } = await fixture(t, ["a", "b", "c"]);
  const reserve = db.studySlot.bind(db);
  let interleave = true;
  db.studySlot = async (...args) => {
    const ok = await reserve(...args);
    if (ok && args[3] && interleave) {
      interleave = false;
      await jobs.retry(await jobs.cancel(await read()));
    }
    return ok;
  };
  await jobs.tick();
  assert.deepEqual(starts, ["b", "c"]);
  assert.equal((await read()).status, "queued");
  assert.equal((await read()).retryGeneration, 1);
  const slots = await db.local.read(state => state.studySlots);
  assert.equal(slots[0].token, (await read("b")).planToken);
  assert.equal(slots[1].token, (await read("c")).planToken);
});

for (const action of ["cancel", "retry"]) test("delayed " + action + " cannot change a newer retry generation", async t => {
  const { jobs, read } = await fixture(t);
  await jobs.stop(); // inspect the stored action independently of dispatch
  const original = await read();
  const canceled = await jobs.cancel(original);
  const next = await jobs.retry(canceled);
  assert.equal(next.retryGeneration, 1);
  const expected = action === "retry" ? await jobs.cancel(next) : next;
  const stale = action === "retry" ? canceled : original;
  assert.deepEqual(await jobs[action](stale), expected);
  assert.deepEqual(await read(), expected);
});

test("cancel during source loading cannot enter the planner, even when the loader ignores abort", async t => {
  const loading = Promise.withResolvers(), unblock = Promise.withResolvers();
  let calls = 0;
  const { jobs, db, read } = await fixture(t, ["a"], {
    observe: (_job, work) => work(),
    loadSources: async () => { loading.resolve(); await unblock.promise; return []; },
    plan: async () => { calls++; throw Error("Unexpected provider"); }
  });
  await db.writeMaterial("a", "course-a", "STUDYINPUT#job-a", { message: "Read", detected: { sourceIds: [], questions: [] } });
  await jobs.tick();
  try {
    await loading.promise;
    await jobs.cancel(await read());
    await jobs.stop();
  } finally { unblock.resolve(); }
  await turn();
  assert.equal(calls, 0);
  assert.equal((await read()).status, "canceled");
  assert.equal(await db.local.read(state => state.studySlots[0].expiresAt), 0);
});

test("stop while the slot is being reserved leaves the job unclaimed", async t => {
  const { db, jobs, read, starts } = await fixture(t);
  const reserve = db.studySlot.bind(db);
  let stopping;
  db.studySlot = async (...args) => {
    const ok = await reserve(...args);
    if (ok && args[3]) stopping = jobs.stop();
    return ok;
  };
  const queued = await read();
  await jobs.tick();
  await stopping;
  assert.deepEqual(starts, []);
  assert.deepEqual(await read(), queued);
  assert.equal(await db.local.read(state => state.studySlots[0].expiresAt), 0);
});

test("stop waits for a delayed claim observer and blocks late provider startup", async t => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const { db, jobs, read } = await fixture(t, ["a"], {
    observe: async (job, work) => {
      if (job.status === "planning") { entered.resolve(); await release.promise; }
      return work();
    },
    loadSources: async () => [],
    plan: async () => { calls++; throw Error("Unexpected provider"); }
  });
  await db.writeMaterial("a", "course-a", "STUDYINPUT#job-a", { message: "Read", detected: { sourceIds: [], questions: [] } });
  await jobs.tick();
  await entered.promise;
  let stopped = false;
  const stopping = jobs.stop().then(() => { stopped = true; });
  try {
    await turn();
    assert.equal(stopped, false);
  } finally {
    release.resolve();
    await stopping;
  }
  assert.equal(calls, 0);
  assert.equal(await db.local.read(state => state.studySlots[0].expiresAt), 0);
  const saved = await read();
  assert.equal(saved.status, "queued");
  assert.equal(saved.planningAttempts, 0);
});

test("conversation deletion still revokes a retry racing a stale list", async t => {
  const { db, jobs, read } = await fixture(t);
  await jobs.stop();
  const list = db.listStudyJobs.bind(db);
  db.listStudyJobs = async (...args) => {
    const snapshot = await list(...args);
    await jobs.retry(await jobs.cancel(snapshot[0]));
    return snapshot;
  };
  await jobs.cancelConversation("a", "course-a", "default");
  assert.equal((await read()).retryGeneration, 1);
  assert.equal((await read()).status, "canceled");
});

test("a claim lost to deletion during a revision conflict releases its reserved slot", async t => {
  const { db, jobs, read, starts } = await fixture(t, ["a", "b", "c"]);
  const save = db.saveStudyJob.bind(db);
  db.saveStudyJob = async (next, ...args) => {
    if (next.userId === "a" && next.status === "planning") {
      // The revision check fails and the next read sees no job at all.
      await db.local.write(state => { delete state.studyJobs[next.id]; });
    }
    return save(next, ...args);
  };
  await jobs.tick();
  assert.equal(await read(), null);
  assert.deepEqual(starts, ["b", "c"]);
});

test("a full study queue probes each busy slot once per poll and still checks every owner", async t => {
  const owners = Array.from("abcdefghijklmnopqrst");
  const { db, jobs, starts, read } = await fixture(t, owners);
  const reserve = db.studySlot.bind(db), course = db.getCourse.bind(db);
  for (const slot of [0, 1]) assert.ok(await reserve(slot, "busy", Date.now() + 60000, true));
  const probes = [], checks = [];
  db.studySlot = (...args) => { if (args[3]) probes.push(args[0]); return reserve(...args); };
  db.getCourse = (user, id) => {
    checks.push(user);
    return user === "t" ? null : course(user, id);
  };
  await jobs.tick();
  assert.deepEqual(checks.sort(), owners);
  assert.equal((await read("t")).status, "canceled");
  assert.deepEqual(starts, []);
  assert.deepEqual(probes, [0, 1]);
  await reserve(1, "busy", 0);
  await jobs.tick();
  assert.deepEqual(starts, ["a"]);
  assert.deepEqual(probes, [0, 1, 0, 1]);
});

test("a local release during polling wakes the queue after re-ranking earlier owners", {timeout:5000}, async t => {
  const release = Promise.withResolvers(), freed = Promise.withResolvers(), second = Promise.withResolvers();
  const { db, jobs, read } = await fixture(t, ["a", "b", "c"], {
    observe: async (job, work) => {
      if (job.status !== "planning") return work();
      if (job.userId !== "a") { second.resolve(job.userId); return; }
      await release.promise;
      await work();
      freed.resolve();
    }
  });
  assert.ok(await db.studySlot(1, "busy", Date.now() + 60000, true));
  const course = db.getCourse.bind(db);
  let released = false;
  db.getCourse = async (user, id) => {
    if (user === "c" && !released) {
      released = true;
      await jobs.cancel(await read());
      release.resolve();
      await freed.promise;
    }
    return course(user, id);
  };
  await jobs.tick();
  assert.equal(await second.promise, "b");
  assert.equal((await read("c")).status, "queued");
});
