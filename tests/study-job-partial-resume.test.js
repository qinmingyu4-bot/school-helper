"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { hydrate } = require("../scripts/material-compat");
const { root, recoveryRoot } = require("./helpers/rollback-root");

for (const outage of ["answer", "review", "none"]) test(outage === "none"
  ? "20 completed questions: both request IDs survive code rollback without new work"
  : "20 questions: resume only missing work after a lost " + outage + " response", async t => {
  const target = await recoveryRoot();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-resume-"));
  const scope = { userId: "student", courseId: "econ", conversationId: "default" };
  const context = { user: { id: scope.userId }, course: { id: scope.courseId }, conversationId: scope.conversationId,
    message: "Solve all questions in Exercises.txt", mode: "guided", attachments: [] };
  const ids = Array.from({ length: 20 }, (_, i) => "q" + (i + 1));
  const paper = { id: "doc:paper", kind: "text", name: "Exercises.txt",
    text: ids.map((_, i) => (i + 1) + ". Explain opportunity cost.").join("\n") };
  const calls = { admit: 0, plan: 0, answer: [], review: [] };
  let online = false, db, jobs;
  function record(phase, questions) {
    const keys = questions.map(q => q.id);
    calls[phase].push(...keys);
    if (!online && outage === phase && keys.includes("q16")) throw Error("Simulated lost provider response");
  }
  function open(checkout) {
    const { StudyBridgeDatabase } = require(path.join(checkout, "lib/database.js"));
    const { createStudyIndex } = require(path.join(checkout, "lib/study-index.js"));
    const { createStudyJobs } = require(path.join(checkout, "lib/study-jobs.js"));
    db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local.file = path.join(dir, "db.json");
    jobs = createStudyJobs({
      db, index: createStudyIndex({ db }), loadSources: async () => [paper], learningInstruction: () => "",
      admitUpload: (_context, work) => { calls.admit++; return work(); },
      saveQuestion: q => db.saveStudyMessage({ ...scope, id: q.messageId, studyJobId: q.studyJobId,
        role: "user", content: q.message, createdAt: q.createdAt }),
      finalize: (job, content) => db.saveStudyMessage({ ...scope, id: job.assistantId, studyJobId: job.id,
        role: "assistant", content, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() }),
      plan: async messages => { calls.plan++; return JSON.stringify({ questions: JSON.parse(messages[1].content).questions }); },
      answer: async messages => {
        const { questions } = JSON.parse(messages[1].content);
        record("answer", questions);
        return JSON.stringify({ answers: questions.map(q => ({ id: q.id, parts: q.parts.map(id => ({
          id, basis: "general", status: "done", text: "Solved_" + q.id + "_end", sources: []
        })) })) });
      },
      verify: async messages => {
        const { proposedAnswers } = JSON.parse(messages[1].content);
        record("review", proposedAnswers);
        return JSON.stringify({ checks: proposedAnswers.map(({ id }) => ({ id, valid: true })) });
      }
    });
  }
  async function finish(job, status) {
    const deadline = Date.now() + 15000;
    while ((await db.pendingStudyJobs()).length) {
      assert.ok(Date.now() < deadline, "study queue did not settle");
      await jobs.tick();
      await delay(5);
    }
    const saved = await jobs.get(scope.userId, scope.courseId, job.id);
    assert.equal(saved.status, status, saved.error);
    return jobs.publicJob(saved);
  }
  open(root);
  // Hold only the last slot release. Publication can finish while the
  // previous writer is still in its finally block.
  let unblock, releasing = false;
  if (outage === "none") {
    const barrier = new Promise(resolve => { unblock = resolve; });
    const release = db.studySlot.bind(db);
    db.studySlot = async (slot, token, until, acquire) => {
      if (until === 0 && token !== "hold" && calls.review.length === 20) {
        releasing = true;
        await barrier;
      }
      return release(slot, token, until, acquire);
    };
  }
  t.after(async () => { unblock?.(); await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  await db.createCourse({ userId: scope.userId, id: scope.courseId, name: "Economics" });
  const submit = key => jobs.create(context, jobs.detectSet({ ...context, sources: [paper] }), key);
  const messages = () => db.listMessages(scope.userId, scope.courseId, Infinity, scope.conversationId);
  const replies = async () => (await messages()).filter(row => row.role === "assistant");
  // Force both network submissions to arrive before work starts, then serialize the four batches.
  for (const slot of [0, 1]) assert.ok(await db.studySlot(slot, "hold", Date.now() + 60000, true));
  const job = await submit("submit-01");
  assert.equal((await submit("submit-02")).id, job.id);
  assert.ok(await db.studySlot(0, "hold", 0));

  async function replayBoth(status) {
    const before = structuredClone(calls), history = await messages();
    const tasks = () => db.listStudyJobs(scope.userId, scope.courseId, scope.conversationId);
    const saved = await tasks();
    for (const key of ["submit-01", "submit-02"]) {
      const result = await submit(key);
      assert.equal(result.id, job.id);
      assert.equal(result.status, status);
    }
    assert.deepEqual(await db.pendingStudyJobs(), []);
    assert.deepEqual(await tasks(), saved);
    assert.deepEqual(await messages(), history);
    assert.deepEqual(calls, before);
  }

  const status = outage === "none" ? "completed" : "partial";
  const first = await finish(job, status);
  assert.equal(first.completed, outage === "none" ? 20 : 15);
  assert.deepEqual(first.remaining, outage === "none" ? [] : ["16", "17", "18", "19", "20"]);
  for (const [i, id] of ids.entries()) assert.equal(first.content.includes("Solved_" + id + "_end"), i < first.completed);
  assert.deepEqual(calls.answer, outage === "answer" ? ids.concat(ids.slice(15)) : ids);
  assert.deepEqual(calls.review, outage === "answer" ? ids.slice(0, 15) : outage === "review" ? ids.concat(ids.slice(15)) : ids);
  await replayBoth(status);

  if (outage === "none") {
    let returned = false;
    const stopped = jobs.stop().then(() => { returned = true; });
    try {
      for (let i=0; i<100 && !releasing; i++) await delay(5);
      assert.equal(releasing, true, "expected to reach final slot release");
      await delay(30);
      assert.equal(returned, false, "stop returned while the last slot release was pending");
    } finally {
      unblock();
      await stopped;
    }
    assert.equal(await db.local.read(state => state.studySlots[0].expiresAt), 0);
  } else await jobs.stop();
  await hydrate(db.local.file);
  online = true;
  open(target);
  const resumed = await jobs.get(scope.userId, scope.courseId, job.id);
  assert.equal((await jobs.publicJob(resumed)).content, first.content);
  await replayBoth(status);
  if (status === "partial") {
    calls.answer.length = calls.review.length = 0;
    const complete = await finish(await jobs.retry(resumed), "completed");
    assert.equal(complete.completed, 20);
    assert.deepEqual(calls.answer, outage === "review" ? [] : ids.slice(15));
    assert.deepEqual(calls.review, ids.slice(15));
    await replayBoth("completed");
  }
  assert.equal(calls.admit, 1);
  assert.equal(calls.plan, 1);
  const original = await replies();
  assert.equal(original.length, 1);
  for (const id of ids) assert.ok(original[0].content.includes("Solved_" + id + "_end"));

  calls.answer.length = calls.review.length = 0;
  const redo = await submit("redo-0001");
  assert.notEqual(redo.id, job.id);
  assert.equal((await finish(redo, "completed")).completed, 20);
  assert.deepEqual(calls.answer, ids);
  assert.deepEqual(calls.review, ids);
  assert.deepEqual((await replies()).map(row => row.studyJobId).sort(), [job.id, redo.id].sort());
  await replayBoth("completed");
});
