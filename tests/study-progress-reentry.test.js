"use strict";
const workspace = require("./helpers/workspace");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const source = workspace.source("study/replies", "study/send");
const scope = { userId: "student", courseId: "math", conversationId: "a" };
const job = { id: "set", messageId: "q", assistantId: "a", conversationId: "a", revision: 1, status: "running", content: "1/20" };
const savedQuestion = { id: "q", role: "user", content: "Solve", attachments: [{ name: "file" }] };
const latest = { ...job, revision: 4, status: "completed", content: "20/20" };
const savedAnswer = { id: "a", role: "assistant", studyJobId: "set", content: latest.content, studyTask: latest };
const previous = { ...savedQuestion, id: "previous" };

function fixture(t, history) {
  const state = { page: "study", mode: "student", user: { id: scope.userId }, studyHistoryKey: "A" };
  const reply = { ...scope, key: "A", user: { role: "user", content: "Solve", clientReplyId: "question-1" },
    assistant: { role: "assistant", pending: true, clientReplyId: "reply-1" } };
  let key = "A";
  const cache = new Map();
  const tasks = require("../public/study-tasks").create({
    getContext: () => scope, request: () => assert.fail("no resubmission"),
    onChange: () => { state.messages = tasks.mergeMessages(state.messages); }
  });
  t.after(() => tasks.clear());
  const removed = [];
  const context = workspace.context({ state, CSS: { escape: String }, studyTasks: tasks, studyReplyKey: () => key, studyHistoryCache: cache,
    root: { querySelector: selector => ({ remove: () => removed.push(selector) }) } });
  vm.runInContext(source.slice(source.indexOf("  function reconcileStudyRows("), source.indexOf("  async function sendStudyChat(")), context);
  state.messages = context.mergeStudyReply(history, reply);
  cache.set("A", { messages: [...state.messages] });
  return { state, reply, cache, tasks, context, removed, leave() { key = "B"; state.studyHistoryKey = "B"; state.messages = [previous]; },
    accept() {
      Object.assign(reply.user, { id: job.messageId });
      Object.assign(reply.assistant, { id: job.assistantId, studyJobId: job.id, studyTask: job, content: job.content, pending: false });
      reply.started = true;
      context.acceptStudyJob(reply, job);
    } };
}

test("history before acknowledgement retains the saved pair, its files and a separate identical prompt", t => {
  const f = fixture(t, [previous, savedQuestion, savedAnswer]);
  f.accept();
  assert.deepEqual(f.removed, ['#messages [data-reply-id="question-1"]', '#messages [data-reply-id="reply-1"]']);
  for (const rows of [f.state.messages, f.cache.get("A").messages]) {
    assert.deepEqual(Array.from(rows, m => m.id), ["previous", "q", "a"]);
    assert.equal(rows[1], savedQuestion);
    assert.equal(rows[2].content, "20/20");
    assert.equal(rows[2].studyTask.revision, 4);
  }
  assert.equal(f.tasks.active(), undefined);
});

test("a returned question alone keeps its pending answer and accepts new progress exactly once", async t => {
  const f = fixture(t, [savedQuestion]);
  f.accept();
  assert.deepEqual(f.removed, ['#messages [data-reply-id="question-1"]']);
  assert.equal(f.cache.get("A").messages[1], f.reply.assistant);
  assert.equal(f.tasks.active().revision, 1);
  await f.tasks.load(scope, Promise.resolve({ jobs: [latest] }));
  assert.deepEqual(Array.from(f.state.messages, m => m.id), ["q", "a"]);
  assert.equal(f.state.messages[1].content, latest.content);
});

test("history arriving after acknowledgement takes precedence over stale placeholders", t => {
  const f = fixture(t, []);
  f.accept();
  const rows = f.context.mergeStudyReply([previous, savedQuestion, savedAnswer], f.reply);
  assert.equal(rows.length, 3);
  assert.equal(rows[2], savedAnswer);
});

test("a late response can reconcile its own cached rows without touching a different chat or account", t => {
  for (const sameUser of [true, false]) {
    const f = fixture(t, [savedQuestion, savedAnswer]);
    f.leave();
    if (!sameUser) { f.state.user.id = "other"; f.cache.clear(); }
    f.accept();
    assert.deepEqual(f.removed, []);
    assert.deepEqual(f.state.messages, [previous]);
    assert.equal(f.tasks.active(), null);
    if (sameUser) assert.equal(f.cache.get("A").messages.length, 2);
    else assert.equal(f.cache.size, 0);
  }
});

test("a stale acknowledgement keeps the in-flight completion read for the same saved job", async t => {
  const f = fixture(t, [savedQuestion]);
  await f.tasks.load(scope, Promise.resolve({ jobs: [{ ...job, revision: 3, content: "5/20" }] }));
  assert.equal(f.tasks.active().revision, 3);
  const before = f.tasks.revision();
  const completion = f.tasks.load(scope, Promise.resolve({ jobs: [latest] }));
  f.accept();
  assert.equal(await completion, true);
  assert.equal(f.tasks.revision(), before);
  assert.equal(f.tasks.active(), undefined);
  assert.deepEqual(Array.from(f.state.messages, m => m.id), ["q", "a"]);
  assert.equal(f.state.messages[1].content, "20/20");
});
