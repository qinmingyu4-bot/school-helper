"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyIndex } = require("../lib/study-index");
const { createStudyJobs } = require("../lib/study-jobs");

for (const scenario of ["same ID", "different IDs", "delayed write"]) test(`overlapping saved-paper requests (${scenario}) solve and review each question once`, async t => {
  const sameId = scenario === "same ID", delayed = scenario === "delayed write";
  let signalEntry, release;
  const entered = new Promise(resolve => { signalEntry = resolve; });
  const resume = new Promise(resolve => { release = resolve; });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-dedup-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const userId = "alice", courseId = "econ", conversationId = "default";
  const context = { user: { id: userId }, course: { id: courseId }, conversationId,
    message: "Solve all questions in Exercises.txt", mode: "guided", attachments: [] };
  const solved = [], reviewed = [], published = [];
  const loadSources = async () => (await db.listDocuments(userId, courseId))
    .map(doc => ({ id: "doc:" + doc.id, name: doc.title, kind: "text", text: doc.text }));
  const service = admitUpload => createStudyJobs({
    admitUpload,
    db, loadSources, index: createStudyIndex({ db }), learningInstruction: () => "",
    saveQuestion: q => db.saveStudyMessage({ id: q.messageId, userId, courseId, conversationId,
      role: "user", studyJobId: q.studyJobId, content: q.message, createdAt: q.createdAt }),
    finalize(job, content) {
      published.push(job.id);
      return db.saveStudyMessage({ id: job.assistantId, userId, courseId, conversationId,
        role: "assistant", studyJobId: job.id, content, createdAt: new Date().toISOString() });
    },
    plan: async messages => JSON.stringify({ questions: JSON.parse(messages[1].content).questions }),
    answer: async messages => JSON.stringify({ answers: JSON.parse(messages[1].content).questions.map(({ id, parts }) => {
      solved.push(id);
      return { id, parts: parts.map(part => ({ id: part, status: "done", basis: "general",
        text: "Solution for " + id, sources: [] })) };
    }) }),
    verify: async messages => JSON.stringify({ checks: JSON.parse(messages[1].content).proposedAnswers.map(({ id }) => {
      reviewed.push(id);
      return { id, valid: true };
    }) })
  });
  const first = service(), second = service(async (_context, work) => {
    if (delayed) { signalEntry(); await resume; }
    return work();
  });
  t.after(async () => {
    await Promise.all([first.stop(), second.stop()]);
    await fs.rm(dir, { recursive: true, force: true });
  });
  await db.createCourse({ id: courseId, userId, name: "Economics" });
  await db.createDocument({ userId, courseId, id: "paper", title: "Exercises.txt",
    text: Array.from({ length: 20 }, (_, i) => `${i + 1}. Explain opportunity cost.`).join("\n") });
  const detected = first.detectSet({ ...context, sources: await loadSources() });
  assert.equal(detected.questions.length, 20);
  const ids = detected.questions.map(q => q.id);
  const messages = () => db.listMessages(userId, courseId, Infinity, conversationId);
  async function finish(job, expectedJobs) {
    const deadline = Date.now() + 10000;
    while ((await db.pendingStudyJobs()).length) {
      assert.ok(Date.now() < deadline, "study job did not finish");
      await first.tick();
      await delay(5);
    }
    const saved = await first.get(userId, courseId, job.id);
    assert.equal(saved.status, "completed");
    assert.equal((await first.publicJob(saved)).completed, 20);
    const expected = expectedJobs.flatMap(() => ids).sort();
    assert.deepEqual([...solved].sort(), expected);
    assert.deepEqual([...reviewed].sort(), expected);
    assert.deepEqual(published, expectedJobs);
    const rows = await messages();
    for (const role of ["user", "assistant"]) {
      assert.deepEqual(rows.filter(m => m.role === role).map(m => m.studyJobId).sort(), [...expectedJobs].sort());
    }
    return saved;
  }

  // Both callers submit against the same queue before a worker can finish a set.
  for (const slot of [0, 1]) assert.ok(await db.studySlot(slot, "hold", Date.now() + 60000, true));
  const other = second.create(context, detected, sameId ? "submit-01" : "submit-02");
  if (delayed) await entered;
  const a = await first.create(context, detected, "submit-01");
  if (!delayed) assert.equal((await other).id, a.id);
  assert.equal((await db.pendingStudyJobs()).length, 1);
  await assert.rejects(first.create({ ...context, thinkingEffort: "high" }, detected, "new-mode"), { statusCode: 409 });
  const changed = structuredClone(detected);
  changed.questions[0].text = "Entirely different question";
  await assert.rejects(first.create(context, changed, "new-paper"), { statusCode: 409 });
  for (const slot of [0, 1]) assert.ok(await db.studySlot(slot, "hold", 0));
  await finish(a, [a.id]);
  release();
  assert.equal((await other).id, a.id);
  await second.stop();
  const original = await first.get(userId, courseId, a.id);
  assert.equal((await db.pendingStudyJobs()).length, 0);
  assert.deepEqual(await db.local.read(state => Object.values(state.materials).filter(row => row.id.startsWith("STUDYACCEPT#"))), []);
  const history = await messages();
  for (const key of sameId ? ["submit-01"] : ["submit-01", "submit-02"]) {
    assert.equal((await first.create(context, detected, key)).id, original.id);
    await assert.rejects(first.create({ ...context, message: "Changed!" }, detected, key), { statusCode: 409 });
  }
  assert.deepEqual(await messages(), history);
  const redo = await first.create(context, detected, "redo-0001");
  assert.notEqual(redo.id, a.id);
  await finish(redo, [a.id, redo.id]);
  assert.deepEqual(await first.get(userId, courseId, a.id), original);
  assert.deepEqual((await messages()).filter(m => m.studyJobId === a.id), history);
});

test("conflicting submissions never borrow a reply or overwrite another staged input", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-conflict-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  const context = { user: { id: "alice" }, course: { id: "econ" }, conversationId: "default",
    mode: "guided", attachments: [], message: "Solve all questions" };
  const detected = { sourceIds: ["doc:a"], questions: [] };
  const service = createStudyJobs({ db, saveQuestion: async q => ({ content: q.message }) });
  await service.stop(); // Leave dispatch disabled while exercising admission.
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await assert.rejects(service.create(context, detected, "shared-001"), { statusCode: 404 });
  assert.equal((await db.pendingStudyJobs()).length, 0);
  assert.deepEqual(await db.local.read(state => Object.keys(state.materials || {})), []);
  await db.createCourse({ id: context.course.id, userId: context.user.id, name: "Economics" });
  const requests = [context, { ...context, message: "Solve all questions with examples" }];
  const outcomes = await Promise.allSettled(requests.map(input => service.create(input, detected, "shared-001")));
  const winner = outcomes.findIndex(result => result.status === "fulfilled");
  assert.notEqual(winner, -1);
  assert.equal(outcomes[1 - winner].reason.statusCode, 409);
  const job = outcomes[winner].value;
  assert.equal((await db.readMaterial("alice", "econ", "STUDYINPUT#" + job.id)).message, requests[winner].message);
  assert.equal((await db.pendingStudyJobs()).length, 1);
  assert.deepEqual(await db.local.read(state => Object.values(state.materials).filter(row => row.id.startsWith("STUDYACCEPT#"))), []);
  // Do not discard older keys or grow a DynamoDB job indefinitely.
  await db.updateStudyJob("alice", "econ", job.id, current => ({
    ...current, requestAliases: Array.from({ length: 128 }, (_, i) => "task_" + String(i).padStart(40, "0"))
  }));
  await assert.rejects(service.create(requests[winner], detected, "excess-id"), { statusCode: 409 });
  assert.equal((await service.create(requests[winner], detected, "shared-001")).id, job.id);
  assert.equal((await db.getStudyJob("alice", "econ", job.id)).requestAliases.length, 128);
});
