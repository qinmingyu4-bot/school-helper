"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const materials = require("../lib/material-files");
const { createStudyIndex } = require("../lib/study-index");
const { createStudyJobs } = require("../lib/study-jobs");

test("a missing result defers Alice's settlement while Bob completes three sets, then resumes without re-solving", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-isolation-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const paper = { id: "doc:paper", name: "Exercises.txt", kind: "text",
    text: Array.from({ length: 10 }, (_, i) => `${i + 1}. Explain opportunity cost.`).join("\n") };
  const solved = [], reviewed = [], published = [];
  let now = Date.now(), preparing = true;
  const jobs = createStudyJobs({
    db, now: () => now, index: createStudyIndex({ db }), loadSources: async () => [paper],
    learningInstruction: () => "Use English.",
    // Pause at the precise boundary between the last reviewed batch and settlement.
    observe(job, work) {
      if (preparing && job.status === "running" && job.batches.every(b => b.status === "done")) return;
      return work();
    },
    saveQuestion: q => db.saveStudyMessage({ id: q.messageId, userId: q.user.id, courseId: q.course.id,
      conversationId: q.conversationId, role: "user", content: q.message, createdAt: q.createdAt }),
    finalize(job, content) {
      published.push(job.id);
      return db.saveStudyMessage({ id: job.assistantId, userId: job.userId, courseId: job.courseId,
        conversationId: job.conversationId, role: "assistant", studyJobId: job.id, content, createdAt: new Date().toISOString() });
    },
    plan: async messages => JSON.stringify({ questions: JSON.parse(messages[1].content).questions }),
    answer: async (messages, files, signal, userId) => {
      const { questions } = JSON.parse(messages[1].content);
      return JSON.stringify({ answers: questions.map(({ id, parts }) => {
        solved.push(userId + ":" + id);
        return { id, parts: parts.map(part => ({ id: part, basis: "general", status: "done",
          text: `${userId} solution ${id}`, sources: [] })) };
      }) });
    },
    verify: async (messages, files, signal, userId) => {
      const { proposedAnswers } = JSON.parse(messages[1].content);
      return JSON.stringify({ checks: proposedAnswers.map(({ id }) => {
        reviewed.push(userId + ":" + id);
        return { id, valid: true };
      }) });
    }
  });
  t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  const courseId = id => "econ-" + id;
  for (const userId of ["alice", "bob"]) await db.createCourse({ userId, id: courseId(userId), name: "Economics" });
  const storedReplies = async id => (await db.listMessages(id, courseId(id), 10, "default"))
    .filter(m => m.role === "assistant").map(m => m.studyJobId);
  const message = "Solve all questions";
  const set = jobs.detectSet({ message, sources: [paper] });
  const create = (id, round) => jobs.create({ user: { id }, course: { id: courseId(id) }, conversationId: "default",
    message, mode: "guided", attachments: [] }, set, "request-" + round);
  const read = job => jobs.get(job.userId, job.courseId, job.id);
  async function until(job, ready) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await jobs.tick();
      const current = await read(job);
      if (ready(current)) return current;
      await delay(5);
    }
    assert.fail(job.userId + " stalled at " + (await read(job)).status);
  }
  const completed = job => job.status === "completed";
  const alice = await create("alice", 0);
  await until(alice, job => job.status === "running" && job.batches.every(b => b.status === "done"));
  // Put the damaged job first, even ahead of a completely new queued job.
  const saved = await db.updateStudyJob(alice.userId, alice.courseId, alice.id, job => ({ ...job, lastDispatch: 0 }));
  const before = await jobs.publicJob(saved);
  assert.equal(before.completed, 10);
  const ref = saved.batches[0].results[0];
  const file = await db.local.read(state => state.materials[`${alice.userId}#${alice.courseId}#${ref}`].file);
  const original = path.join(materials.root(db.local.file), materials.hash(JSON.stringify([alice.userId, alice.courseId])),
    materials.hash(ref), file.digest + ".json");
  await fs.rename(original, original + ".offline");
  let reads = 0;
  const readMaterial = db.readMaterial.bind(db);
  db.readMaterial = (...args) => {
    if (args[2] === ref) reads++;
    return readMaterial(...args);
  };
  preparing = false;
  const replies = [];
  for (let round = 1; round <= 3; round++) {
    const bob = await until(await create("bob", round), completed);
    replies.push(bob.id);
    const view = await jobs.publicJob(bob);
    assert.equal(view.completed, 10);
    assert.match(view.content, /bob solution q10/);
    assert.doesNotMatch(view.content, /alice/);
    assert.deepEqual(published, replies);
    assert.deepEqual(await storedReplies("bob"), replies);
    assert.deepEqual(await storedReplies("alice"), []);
    const deferred = await read(alice);
    assert.equal(deferred.status, "running");
    assert.deepEqual(deferred.batches, saved.batches);
    await jobs.tick();
    assert.equal(reads, round, "one file probe per backoff window");
    if (round < 3) now += 1000 * 2 ** (round - 1);
  }
  // Restore while the third backoff is still closed. A worker can wake the
  // scheduler during rename. Advancing first could schedule a fourth miss
  // whose 8-second deadline the frozen clock would never reach.
  await fs.rename(original + ".offline", original);
  now += 3999;
  await jobs.tick();
  assert.equal(reads, 3, "restoring the file must not bypass backoff");
  now++;
  const restored = await until(alice, completed);
  assert.equal(reads, 4, "one recovery probe when the deadline arrives");
  assert.deepEqual(restored.batches, saved.batches);
  assert.equal((await jobs.publicJob(restored)).content, before.content);
  assert.deepEqual(published, [...replies, alice.id]);
  assert.deepEqual(await storedReplies("alice"), [alice.id]);
  assert.deepEqual(await storedReplies("bob"), replies);
  const expected = ["alice", "bob", "bob", "bob"].flatMap(id => set.questions.map(q => id + ":" + q.id)).sort();
  assert.deepEqual(solved.sort(), expected);
  assert.deepEqual(reviewed.sort(), expected);
});

test("an unavailable prerequisite releases the slot and preserves the remaining attempt and draft", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-prerequisite-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const calls = [], replies = [];
  let now = Date.now();
  const jobs = createStudyJobs({
    db, now: () => now, index: { retrieveBatch: async () => ({ q2: [] }) },
    loadSources: async () => [], learningInstruction: () => "",
    answer: async messages => {
      const { questions, completedDependencies } = JSON.parse(messages[1].content);
      calls.push(["solve", questions.map(q => q.id), completedDependencies.map(q => q.id)]);
      return JSON.stringify({ answers: [{ id: "q2", parts: [{ id: "answer", status: "done",
        basis: "general", text: "Second solution", sources: [] }] }] });
    },
    verify: async messages => {
      calls.push(["review", JSON.parse(messages[1].content).proposedAnswers.map(q => q.id)]);
      return JSON.stringify({ checks: [{ id: "q2", valid: true }] });
    },
    finalize: async (job, content) => replies.push(content)
  });
  t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  await db.createCourse({ id: "math", userId: "alice", name: "Math" });
  const write = (ref, value) => db.writeMaterial("alice", "math", ref, value);
  const questions = [1, 2].map(n => ({ id: "q" + n, number: String(n), text: "Calculate " + n,
    parts: ["answer"], dependsOn: n === 2 ? ["q1"] : [] }));
  const batches = [
    { id: "b1", status: "done", attempts: 1, allIds: ["q1"], questionIds: [], results: ["STUDYRESULT#task#b1"] },
    { id: "b2", status: "pending", attempts: 1, allIds: ["q2"], questionIds: ["q2"], dependencies: ["b1"],
      draft: "STUDYRESULT#task#draft#b2", resuming: true }
  ];
  await write("STUDYINPUT#task", { message: "Solve all questions" });
  await write("STUDYPLAN#task", { questions, sourceRevisions: [] });
  // This draft is for different inputs. Preserve it on deferral but never publish it.
  await write(batches[1].draft, { key: "old-input", raw: "Obsolete draft" });
  const saved = await db.saveStudyJob({ userId: "alice", courseId: "math", conversationId: "default", id: "task",
    createdAt: new Date().toISOString(), status: "running", questions, batches });
  async function untilIdle(ready) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await jobs.tick();
      const job = await jobs.get("alice", "math", "task");
      if (ready(job) && await db.local.read(state => Object.values(state.studySlots || {}).every(s => !s.expiresAt))) return job;
      await delay(5);
    }
    assert.fail("Job did not release the slot and reach the expected state");
  }
  let revision = saved.revision;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const deferred = await untilIdle(job => job.revision > revision && job.batches[1].status === "pending");
    assert.deepEqual(deferred.batches, batches);
    assert.deepEqual(calls, []);
    assert.deepEqual(replies, []);
    revision = deferred.revision;
    if (attempt === 1) now += 1000;
  }
  // Publish the prerequisite before the second retry becomes eligible.
  await write(batches[0].results[0], { answers: [{ id: "q1", number: "1",
    parts: [{ id: "answer", status: "done", text: "First solution", sources: [] }] }] });
  now += 2000;
  const completed = await untilIdle(job => job.status === "completed");
  assert.deepEqual(completed.batches[0], batches[0]);
  assert.equal(completed.batches[1].attempts, 2);
  assert.deepEqual(calls, [["solve", ["q2"], ["q1"]], ["review", ["q2"]]]);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /First solution[\s\S]*Second solution/);
  assert.doesNotMatch(replies[0], /Obsolete draft/);
});
