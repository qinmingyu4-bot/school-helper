"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { createStudyJobs } = require("../lib/study-jobs");
const { general } = require("../public/chat-spaces");

const owner = ["alice", "math"];
const scope = { userId: "alice", courseId: "math", conversationId: "default" };
const question = { ...scope, id: "q", role: "user", content: "Explain", attachmentRef: "CHAT#2026#q" };
const attachments = [{ name: "a.pdf", text: "body", figures: ["private"], dataUrl: "private" }];
const task = { ...scope, id: "job", messageId: "q", assistantId: "a", createdAt: "2026-01-01T00:00:00.000Z",
  status: "accepting", acceptRef: "STUDYACCEPT#job#attempt", batches: [], questions: [] };
const answer = { ...scope, id: "a", role: "assistant", content: "Answer", studyJobId: "job", createdAt: "2026-01-01T00:00:00.001Z" };

async function fixture(t, backend) {
  const db = Object.create(StudyBridgeDatabase.prototype);
  if (backend === "local") {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sb-chat-write-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    db.local = new LocalStore(path.join(directory, "db.json"));
  } else {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, op === "Query" ? { Limit: 100, ...body } : body);
  }
  const courseGuard = await db.createCourse({ id: "math", userId: "alice" });
  const rows = async () => db.dynamo ? db.dynamo.query("MATERIAL#alice#math") :
    db.local.read(state => Object.values(state.materials || {}));
  return { db, courseGuard, rows };
}

for (const backend of ["local", "DynamoDB"]) {
  test(backend + " late writes cannot restore a course or its default chat, general chat still works", async t => {
    const { db, courseGuard, rows } = await fixture(t, backend);
    await db.deleteCourse(...owner);
    await assert.rejects(db.createConversation(...owner, "new", { courseGuard }), { statusCode: 404 });
    await assert.rejects(db.renameConversation(...owner, "default", "renamed", { courseGuard }), { statusCode: 404 });
    await assert.rejects(db.createMessage(question, { courseGuard, attachments }), { statusCode: 404 });
    await assert.rejects(db.createMessage(answer, { courseGuard }), { statusCode: 404 });
    assert.deepEqual(await rows(), []);
    assert.deepEqual(await db.listMessages(...owner), []);
    await db.createMessage({ ...question, courseId: general.id }, { courseGuard: general, attachments });
    assert.equal((await db.listMessages("alice", general.id)).length, 1);
  });

  test(backend + " deleting the conversation before admission cannot queue a task or leak staged files", async t => {
    const { db, courseGuard, rows } = await fixture(t, backend);
    const chat = await db.createConversation(...owner, "chat", { courseGuard });
    await db.deleteConversation(...owner, chat.id);
    await assert.rejects(db.saveStudyJob({ ...task, conversationId: chat.id }, null, null,
      { courseGuard, input: { attachments } }), { statusCode: 404 });
    assert.deepEqual(await db.pendingStudyJobs(), []);
    assert.deepEqual(await rows(), []);
  });

  test(backend + " failed commit publishes neither a message nor its attachments", async t => {
    const { db, courseGuard, rows } = await fixture(t, backend);
    const error = Object.assign(new Error("rejected commit"), { code: "TransactionCanceledException" });
    const store = db.dynamo || db.local;
    store[db.dynamo ? "transactPut" : "save"] = async () => { throw error; };
    await assert.rejects(db.createMessage(question, { courseGuard, attachments }), /rejected commit/);
    if (db.local) db.local = new LocalStore(db.local.file);
    assert.deepEqual(await rows(), []);
    assert.deepEqual(await db.listMessages(...owner), []);
  });

  test(backend + " a lost acknowledgement keeps the accepted message and both attachment forms", async t => {
    const { db, courseGuard } = await fixture(t, backend);
    const store = db.dynamo || db.local, method = db.dynamo ? "transactPut" : "write";
    const commit = store[method].bind(store);
    store[method] = async (...args) => {
      store[method] = commit;
      await commit(...args);
      throw new Error("lost response");
    };
    await assert.rejects(db.createMessage(question, { courseGuard, attachments }), /lost response/);
    if (db.local) db.local = new LocalStore(db.local.file);
    assert.equal((await db.listMessages(...owner)).length, 1);
    assert.deepEqual(await db.readMaterial(...owner, question.attachmentRef), attachments);
    assert.deepEqual(await db.readMaterial(...owner, "STUDYSOURCE#" + question.attachmentRef), [{ name: "a.pdf", text: "body" }]);
  });

  test(backend + " duplicate questions never overwrite committed files", async t => {
    const { db, courseGuard } = await fixture(t, backend);
    await db.saveStudyJob(task, null, null, { courseGuard });
    const record = { ...question, studyJobId: task.id, createdAt: task.createdAt };
    const first = await db.saveStudyMessage(record, { attachments });
    const replay = await db.saveStudyMessage(record, { attachments: [{ name: "other" }] });
    assert.deepEqual(replay, first);
    assert.deepEqual(await db.readMaterial(...owner, question.attachmentRef), attachments);
    assert.equal((await db.listMessages(...owner)).length, 1);
  });

  test(backend + " cancellation and manual retries invalidate old claims, unrelated job revisions do not", async t => {
    const { db, courseGuard } = await fixture(t, backend);
    const batch = { id: "b", status: "running", token: "old" };
    const job = await db.saveStudyJob({ ...task, status: "running", batches: [batch] }, null, null, { courseGuard });
    const jobs = createStudyJobs({ db });
    await jobs.stop();
    const canceled = await jobs.cancel(job);
    await assert.rejects(db.saveStudyMessage(answer, { jobGuard: job }), { code: "StudyClaimLost" });
    const retried = await jobs.retry(canceled);
    await assert.rejects(db.saveStudyMessage(answer, { jobGuard: job }), { code: "StudyClaimLost" });
    await assert.rejects(db.writeMaterial(...owner, "STUDYRESULT#job#b", {}, { jobGuard: job, batch }), { code: "StudyClaimLost" });
    const current = await db.saveStudyJob({ ...retried, status: "running", batches: [] }, retried.revision);
    await db.saveStudyJob({ ...current, lastDispatch: 42 }, current.revision);
    assert.equal((await db.saveStudyMessage(answer, { jobGuard: current })).content, answer.content);
    assert.equal((await db.listMessages(...owner)).length, 1);
  });

  test(backend + " conversation deletion preserves unrelated files sharing a job id or prefix", async t => {
    const { db, courseGuard } = await fixture(t, backend);
    await db.saveStudyJob({ ...task, status: "completed" }, null, null, { courseGuard });
    for (const id of ["STUDYINPUT#job", "STUDYINPUT#job2", "DOCFILE#job#PDF"]) await db.writeMaterial(...owner, id, { id });
    await db.deleteConversation(...owner, "default");
    assert.equal(await db.getStudyJob(...owner, "job"), null);
    for (const id of ["STUDYINPUT#job2", "DOCFILE#job#PDF"]) assert.deepEqual(await db.readMaterial(...owner, id), { id });
    if (db.dynamo) await assert.rejects(db.readMaterial(...owner, "STUDYINPUT#job"), { materialIssue: "missing" });
    else assert.equal(await db.readMaterial(...owner, "STUDYINPUT#job"), null);
  });
}

test("DynamoDB deletion between validation and transaction blocks a late assistant reply", async t => {
  const { db, courseGuard } = await fixture(t, "DynamoDB");
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async records => {
    db.dynamo.transactPut = transact;
    await db.deleteCourse(...owner);
    return transact(records);
  };
  await assert.rejects(db.createMessage({ ...scope, id: "m", role: "assistant", content: "late" }, { courseGuard }), { statusCode: 404 });
  assert.deepEqual(await db.listMessages(...owner), []);
});

for (const backend of ["local", "DynamoDB"]) {
  test(backend + " cancel during question acceptance never queues early and explicit retry resumes from the saved input", async t => {
    const { db, courseGuard } = await fixture(t, backend);
    const context = { user: { id: "alice" }, course: courseGuard, conversationId: "default", message: "Explain",
      attachments, mode: "guided" };
    const save = q => db.saveStudyMessage({ ...scope, id: q.messageId, role: "user", content: q.message, studyJobId: q.studyJobId,
      createdAt: q.createdAt, attachmentRef: "CHAT#" + q.createdAt + "#" + q.messageId }, { attachments: q.attachments, jobGuard: q.jobGuard });
    const jobs = createStudyJobs({ db, saveQuestion: async q => {
      await jobs.cancel(await db.getStudyJob(...owner, q.studyJobId));
      return save(q);
    } });
    await jobs.stop();
    const canceled = await jobs.create(context, { sourceIds: ["upload:0"], questions: [] }, "accept-then-stop");
    assert.equal(canceled.status, "canceled");
    assert.deepEqual(await db.listMessages(...owner), []);
    assert.deepEqual(await db.pendingStudyJobs(), []);
    assert.equal((await db.readMaterial(...owner, canceled.acceptRef)).context.message, "Explain");
    const retry = await jobs.retry(canceled);
    assert.equal(retry.status, "accepting");
    const resumed = createStudyJobs({ db, saveQuestion: save });
    await resumed.tick();
    await resumed.stop();
    assert.equal((await db.getStudyJob(...owner, canceled.id)).status, "queued");
    const messages = await db.listMessages(...owner);
    assert.equal(messages.length, 1);
    assert.deepEqual(await db.readMaterial(...owner, messages[0].attachmentRef), attachments);
    assert.equal((await db.readMaterial(...owner, "STUDYINPUT#" + canceled.id)).message, "Explain");
  });
}
