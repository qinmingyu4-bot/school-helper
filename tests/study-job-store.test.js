const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
function database() {
  const db = new StudyBridgeDatabase(), rows = new Map();
  const key = (pk, sk) => JSON.stringify([pk, sk]);
  db.dynamo = {
    get: async (pk, sk) => structuredClone(rows.get(key(pk, sk)) || null),
    query: async (pk, prefix) => [...rows].filter(([id]) => { const [p, s] = JSON.parse(id); return p === pk && s.startsWith(prefix); }).map(([, value]) => structuredClone(value)),
    transactPut: async (records) => {
      for (const record of records) {
        const old = rows.get(key(record.pk, record.sk));
        if (record.createOnly && old || record.expectedData !== undefined && JSON.stringify(old) !== JSON.stringify(record.expectedData)) throw Object.assign(Error("Conflict"), { code: "TransactionCanceledException" });
      }
      for (const record of records) if (!record.checkOnly) { if (record.deleteOnly) rows.delete(key(record.pk, record.sk)); else rows.set(key(record.pk, record.sk), structuredClone(record.data)); }
    }
  };
  return db;
}
test("cloud task revisions and global two-slot leases are conditional across competing workers", async () => {
  const db = database();
  const leased = await Promise.all(Array.from({ length: 20 }, (_, n) => db.studySlot(n % 2, `worker-${n}`, Date.now() + 10000, true)));
  assert.equal(leased.filter(Boolean).length, 2);
  assert.equal(await db.studySlot(0, "foreign-token", 0), false);
  assert.equal(await db.studySlot(0, "worker-0", 0), true);
  assert.equal(await db.studySlot(0, "replacement", Date.now() + 10000, true), true);
  assert.equal(await db.studySlot(0, "worker-0", 0), false);
  const job = { id: "task", userId: "alice", courseId: "math", conversationId: "default", createdAt: new Date().toISOString(), status: "queued" };
  const saves = await Promise.allSettled([db.saveStudyJob(job), db.saveStudyJob(job)]);
  assert.equal(saves.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await db.pendingStudyJobs()).length, 1);
  await db.updateStudyJob("alice", "math", "task", (job) => ({ ...job, status: "completed" }));
  assert.equal((await db.pendingStudyJobs()).length, 0);
  assert.equal(await db.getStudyJob("bob", "math", "task"), null);
});

const task = (id, scope = {}) => ({ id, userId: "alice", courseId: "math", conversationId: "default",
  createdAt: new Date().toISOString(), status: "accepting", fingerprint: "same-paper", ...scope });

async function competingStores(t, backend) {
  const a = database(), b = new StudyBridgeDatabase();
  if (backend === "cloud") b.dynamo = a.dynamo;
  else {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-admission-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    a.dynamo = b.dynamo = null;
    a.local.file = path.join(dir, "db.json");
    b.local = a.local;
  }
  return [a, b];
}
async function onlyWinner(db, submissions) {
  const results = await Promise.allSettled(submissions);
  const winners = results.filter(result => result.status === "fulfilled");
  assert.equal(winners.length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.statusCode, 409);
  const job = winners[0].value;
  assert.deepEqual(await db.pendingStudyJobs(), [job]);
  return job;
}

for (const backend of ["local", "cloud"]) {
  test(backend + " queues the same active states the study page polls", async t => {
    const [writer, reader] = await competingStores(t, backend);
    const { active } = require("../public/study-tasks");
    const running = ["accepting", "queued", "planning", "running"];
    const other = ["completed", "partial", "needs_input", "canceled", "failed", "unknown"];
    for (const status of [...running, ...other]) {
      const job = task("job-" + status, { status, conversationId: "chat-" + status });
      assert.equal(active(job), running.includes(status), status);
      await writer.saveStudyJob(job);
    }
    assert.deepEqual((await reader.pendingStudyJobs()).map(job => job.status).sort(), running.slice().sort());
  });

  test(backend + " admits one concurrent job per conversation and permits a fresh job after completion", async t => {
    const [a, b] = await competingStores(t, backend);
    const winner = await onlyWinner(a, [a.saveStudyJob(task("first")), b.saveStudyJob(task("second"))]);
    assert.deepEqual(await b.listStudyJobs("alice", "math", "default"), [winner]);
    await a.saveStudyJob({ ...winner, status: "completed" }, winner.revision);
    const redo = await b.saveStudyJob(task("redo"));
    assert.deepEqual(await a.pendingStudyJobs(), [redo]);
    assert.equal((await b.getStudyJob("alice", "math", winner.id)).status, "completed");
  });

  test(backend + " rejects a delayed write when a matching job finished during staging", async t => {
    const [a, b] = await competingStores(t, backend);
    const fast = await a.saveStudyJob(task("fast"));
    await a.saveStudyJob({ ...fast, status: "completed" }, fast.revision);
    await assert.rejects(b.saveStudyJob(task("slow"), null, job => job.id === "fast"), { statusCode: 409 });
    assert.deepEqual(await b.pendingStudyJobs(), []);
    assert.equal((await b.saveStudyJob(task("redo"), null, () => false)).id, "redo");
  });

  test(backend + " arbitrates a canceled job retry racing a fresh submission", async t => {
    const [a, b] = await competingStores(t, backend);
    const old = await a.saveStudyJob(task("old"));
    await a.saveStudyJob({ ...old, status: "canceled" }, old.revision);
    const retry = () => a.updateStudyJob("alice", "math", "old", job => ({ ...job, status: "queued" }));
    const winner = await onlyWinner(b, [retry(), b.saveStudyJob(task("new"))]);
    if (winner.id === "new") {
      await assert.rejects(retry(), { statusCode: 409 });
      assert.equal((await a.getStudyJob("alice", "math", "old")).status, "canceled");
    } else assert.equal(await b.getStudyJob("alice", "math", "new"), null);
  });

  test(backend + " keeps identical papers independent across users, courses and conversations", async t => {
    const [a, b] = await competingStores(t, backend);
    const jobs = [task("first"), task("user", { userId: "bob" }), task("course", { courseId: "music" }),
      task("chat", { conversationId: "other" })];
    await Promise.all(jobs.map((job, i) => (i % 2 ? a : b).saveStudyJob(job)));
    assert.deepEqual((await a.pendingStudyJobs()).map(job => job.id).sort(), jobs.map(job => job.id).sort());
  });
}

test("cloud admission respects active jobs written before the conversation guard existed", async () => {
  const db = database();
  const legacy = { ...task("legacy"), status: "running", revision: 1, kind: "studyJob" };
  await db.dynamo.transactPut([{ pk: "USER#alice", sk: "COURSE#math#STUDYJOB#legacy", type: "studyJob", data: legacy }]);
  await assert.rejects(db.saveStudyJob(task("other")), { statusCode: 409 });
  await db.saveStudyJob({ ...legacy, status: "completed" }, legacy.revision);
  assert.equal((await db.saveStudyJob(task("other"))).id, "other");
});
