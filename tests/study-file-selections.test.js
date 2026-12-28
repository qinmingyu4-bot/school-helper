"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { createChatDelivery } = require("../lib/chat-delivery");
const { createStudyChatWrites } = require("../lib/study-chat-writes");
const { createStudyJobs } = require("../lib/study-jobs");
const { memoryDynamo } = require("./helpers/community-dynamo");
const library = require("../lib/chat-file-library");

const user = { id: "alice" };
const course = { id: "econ", userId: user.id };
const scope = [user.id, course.id, "default"];

async function fixture(t, memory = false) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-file-selections-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const open = () => {
    const db = new StudyBridgeDatabase();
    db.local.file = path.join(dir, "db.json");
    db.dynamo = null;
    return db;
  };
  const db = open();
  if (memory) {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, ["Query", "Scan"].includes(op) ? { ...body, Limit: 8 } : body);
  }
  await db.createCourse(course);
  const files = ["one", "two"].map(text => ({ kind: "text", name: text + ".txt", text, size: 3 }));
  await db.createMessage({
    id: "m", userId: user.id, courseId: course.id, conversationId: "default",
    role: "user", content: "upload", attachmentRef: "CHAT#1#m"
  }, { courseGuard: course, attachments: files });
  return { db, open };
}

function sender(db) {
  const { saveChatQuestion } = createChatDelivery({
    db, chatAttachmentLabel: () => "", storageQuota: { withUpload: (owner, bytes, work) => work() }
  });
  const writes = createStudyChatWrites({
    db, saveChatQuestion, usage: { mode() {} }, readJson: req => req,
    normalizeChatAttachments: async () => [], streamCourseChat: (req, res, context) => context,
    sendError: (_, statusCode) => { throw Object.assign(Error("rejected"), { statusCode }); }
  });
  return { select: body => writes.send({ stream: true, ...body }, {}, user, course.id, course), saveChatQuestion };
}

for (const mode of ["local", "memoryDynamo"]) test(mode + ": explicit file numbers keep the question, order and trusted names", async t => {
  const { db } = await fixture(t, mode === "memoryDynamo");
  const { select, saveChatQuestion } = sender(db);
  const message = "Compare file 1 with my selection";
  const result = await select({ message, fileNumbers: [2, 2], fileReferences: [{ number: 2, name: "forged" }] });
  assert.equal(result.message, message);
  assert.deepEqual(result.referencedFiles.map(f => f.text), ["two", "one"]);
  const saved = await saveChatQuestion(result);
  assert.equal(saved.displayText, message);
  assert.deepEqual(saved.fileReferences, [{ number: 2, name: "two.txt" }]);
  const only = await select({ fileNumbers: [1] });
  assert.ok(only.message);
  assert.equal((await saveChatQuestion(only)).displayText, "");
  const docs = await select({ message: "Explain\n\nPaper excerpt\nfile 2", docsQuestionLength: 7, fileNumbers: [1] });
  assert.deepEqual(docs.referencedFiles.map(f => f.text), ["one"]);
  const ordinary = await select({ message: "文件二", fileNumbers: [] });
  assert.deepEqual(ordinary.referencedFiles.map(f => f.text), ["two"]);
  assert.equal(Object.hasOwn(ordinary, "fileReferences"), false);
});

test("selections reject invalid, foreign and missing file numbers before saving or dispatching", async t => {
  const { db } = await fixture(t);
  const { select } = sender(db);
  for (const fileNumbers of [null, {}, "1", [0], [-1], ["1"], [1.1], [3], [1, 99]]) {
    await assert.rejects(select({ fileNumbers, message: "Review" }), { statusCode: 400 });
  }
  for (const [owner, id, chat] of [["bob", "econ", "default"], ["alice", "other", "default"], ["alice", "econ", "other"]]) {
    await assert.rejects(library.resolve(db, owner, id, chat, "", { id }, [1]), { statusCode: 400 });
  }
  await assert.rejects(select({ conversationId: "other", fileNumbers: [1] }), { statusCode: 404 });
  assert.equal((await db.listMessages(...scope.slice(0, 2), Infinity, scope[2])).length, 1);
});

test("reopening a selected-file task keeps its receipt and rejects a changed selection for the same request", async t => {
  const { db, open } = await fixture(t);
  async function service(store) {
    const { select, saveChatQuestion } = sender(store);
    const jobs = createStudyJobs({ db: store, saveQuestion: saveChatQuestion });
    await jobs.stop(); // Only exercise durable admission and receipt replay, never a provider.
    const detected = { sourceIds: ["attachment:CHAT#1#m:0"], questions: [] };
    return async fileNumbers => jobs.create(await select({ message: "Review", fileNumbers }), detected, "request-file");
  }
  const send = await service(db);
  const job = await send([1]);
  const next = open();
  const replay = await service(next);
  assert.equal((await replay([1])).id, job.id);
  await assert.rejects(replay([2]), { statusCode: 409 });
  await assert.rejects(replay([]), { statusCode: 409 });
  assert.deepEqual((await next.getStudyQuestion(...scope, job)).fileReferences, [{ number: 1, name: "one.txt" }]);
  assert.equal((await next.listStudyJobs(...scope)).length, 1);
});
