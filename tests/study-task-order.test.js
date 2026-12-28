"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../public/study-tasks"), "utf8");
const scope = { userId: "alice", courseId: "math", conversationId: "default" };
const task = (status, revision) => ({ id: "task_one", messageId: "question", assistantId: "answer",
  status, conversationId: scope.conversationId, content: status + "-" + revision,
  ...(revision == null ? {} : { revision }) });

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Drive each poll explicitly, without sleeping or replacing timers in the test runner.
function fixture(t) {
  const timers = new Set(), reads = [], writes = [];
  const page = {
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); }
  };
  vm.runInNewContext(source, page);
  let context = scope;
  const ctl = page.StudyBridgeStudyTasks.create({
    getContext: () => context,
    request(_path, options) {
      if (options?.method === "POST") {
        const pending = deferred();
        writes.push({ ...pending, action: options.body.action });
        return pending.promise;
      }
      return Promise.resolve(reads.shift());
    }
  });
  t.after(() => ctl.clear());
  return {
    ctl, writes, reads, timers,
    switchTo(next) { context = next; },
    snapshot: (...jobs) => ctl.load(context, Promise.resolve({ jobs })),
    displayed: () => ctl.mergeMessages([{ id: "question" }])[1]?.studyTask,
    async poll(...jobs) {
      assert.equal(timers.size, 1, "one poll must remain scheduled");
      const [callback] = timers;
      timers.delete(callback);
      reads.push({ jobs });
      callback();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads.length, 0);
    }
  };
}

test("retry revision 3 survives a stale failed poll at revision 2 and keeps polling to completion", async t => {
  const f = fixture(t);
  await f.snapshot(task("failed", 2));
  const retry = f.ctl.action("task_one", "retry");
  f.writes[0].resolve({ job: task("queued", 3) });
  await retry;
  await f.poll(task("failed", 2));
  assert.equal(f.displayed().status, "queued");
  assert.equal(f.ctl.active().revision, 3);
  await f.poll(task("running", 4));
  assert.equal(f.displayed().revision, 4);
  await f.poll(task("completed", 5));
  assert.equal(f.displayed().content, "completed-5");
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.writes.map(w => w.action), ["retry"]);
});

test("refresh cannot revive a canceled task but an intentional newer retry can", async t => {
  const f = fixture(t);
  await f.snapshot(task("running", 2));
  const cancel = f.ctl.action("task_one", "cancel");
  f.writes[0].resolve({ job: task("canceled", 3) });
  await cancel;
  await f.snapshot(task("running", 2));
  assert.equal(f.displayed().status, "canceled");
  await f.snapshot(task("running", 3));
  assert.equal(f.displayed().status, "canceled");
  assert.equal(f.timers.size, 0);
  await f.snapshot(task("queued", 4));
  assert.equal(f.ctl.active().revision, 4);
  assert.equal(f.timers.size, 1);
});

test("a delayed cancel response does not hide a newer retry observed by polling", async t => {
  const f = fixture(t);
  await f.snapshot(task("running", 2));
  const cancel = f.ctl.action("task_one", "cancel");
  await f.poll(task("queued", 4));
  f.writes[0].resolve({ job: task("canceled", 3) });
  await cancel;
  assert.equal(f.displayed().revision, 4);
  assert.equal(f.timers.size, 1);
  assert.equal(f.writes.length, 1);
});

test("a late retry response and its re-entry GET cannot replace a newer completed answer", async t => {
  const f = fixture(t);
  await f.snapshot(task("failed", 2));
  const retry = f.ctl.action("task_one", "retry");
  await f.snapshot(task("completed", 5));
  f.reads.push({ jobs: [task("queued", 3)] });
  f.writes[0].resolve({ job: task("queued", 3) });
  await retry;
  assert.equal(f.displayed().content, "completed-5");
  assert.equal(f.timers.size, 0);
  assert.equal(f.ctl.retrying(), false);
  assert.equal(f.writes.length, 1);
});

test("late acceptance cannot replace newer content or restart terminal polling", async t => {
  const f = fixture(t);
  await f.snapshot(task("completed", 7));
  f.ctl.accept(scope, task("queued", 1));
  assert.equal(f.displayed().content, "completed-7");
  assert.equal(f.timers.size, 0);
});

for (const field of ["userId", "courseId", "conversationId"]) {
  test("switching " + field + " discards old reads and accepts fresh progress on return", async t => {
    const f = fixture(t);
    await f.snapshot(task("running", 2));
    const slow = deferred();
    const pending = f.ctl.load(scope, slow.promise);
    const next = { ...scope, [field]: "other" };
    f.switchTo(next);
    await f.snapshot({ ...task("queued", 1), conversationId: next.conversationId });
    slow.resolve({ jobs: [task("failed", 99)] });
    await pending;
    f.ctl.accept(scope, task("canceled", 100));
    assert.equal(f.displayed().content, "queued-1");
    f.switchTo(scope);
    await f.snapshot(task("running", 5));
    assert.equal(f.displayed().content, "running-5");
    await f.poll(task("completed", 6));
    assert.equal(f.displayed().revision, 6);
    assert.equal(f.timers.size, 0);
  });
}

test("legacy snapshots still advance, but cannot downgrade an explicitly versioned job", async t => {
  const f = fixture(t);
  await f.snapshot(task("queued"));
  await f.poll(task("running"));
  assert.equal(f.displayed().status, "running");
  await f.poll(task("completed", 8));
  await f.snapshot(task("failed"));
  assert.equal(f.displayed().content, "completed-8");
  assert.equal(f.timers.size, 0);
});

test("a retry in the previous course cannot invalidate the new course's pending read", async t => {
  const f = fixture(t);
  await f.snapshot(task("failed", 2));
  const retry = f.ctl.action("task_one", "retry");
  const next = { ...scope, courseId: "history" }, slow = deferred();
  f.switchTo(next);
  const reading = f.ctl.load(next, slow.promise);
  f.writes[0].resolve({ job: task("queued", 3) });
  await retry;
  slow.resolve({ jobs: [task("running", 1)] });
  assert.equal(await reading, true);
  assert.equal(f.displayed().content, "running-1");
});

test("a discarded read error must not mark a newly accepted task as disconnected", async t => {
  const f = fixture(t);
  let reject;
  const loading = f.ctl.load(scope, new Promise((_, fail) => { reject = fail; }));
  f.ctl.accept(scope, task("queued", 3));
  reject(Error("old connection"));
  await loading;
  assert.doesNotMatch(f.ctl.html(f.displayed()), /进度暂时无法更新/);
  assert.equal(f.timers.size, 1);
});

test("a mixed snapshot advances other jobs while filtering stale revisions independently", async t => {
  const f = fixture(t);
  const second = { ...task("running", 1), id: "task_two", messageId: "q2", assistantId: "a2" };
  await f.snapshot(task("queued", 3), second);
  await f.poll(task("failed", 2), { ...second, revision: 2, status: "completed", content: "second answer" });
  const messages = f.ctl.mergeMessages([{id:"question"}, {id:"q2"}]);
  assert.equal(messages[1].studyTask.revision, 3);
  assert.equal(messages[3].content, "second answer");
  assert.equal(f.timers.size, 1);
});

test("an invalid revision and duplicate IDs cannot replace trusted progress", async t => {
  const f = fixture(t);
  await f.snapshot(task("running", 3));
  for (const invalid of ["4", -1, 1.5, Number.MAX_VALUE]) {
    assert.equal(await f.snapshot(task("failed", invalid)), false);
    assert.equal(f.displayed().content, "running-3");
  }
  assert.equal(await f.snapshot(task("failed", 4), task("running", 5)), false);
  assert.equal(f.displayed().content, "running-3");
  await f.poll(task("completed", 6));
  assert.equal(f.timers.size, 0);
});

test("pausing during a retry or cancel keeps the write unique and refuses a pre-write snapshot", async t => {
  for (const action of ["retry","cancel"]) {
    const f = fixture(t);
    const before = task(action === "retry" ? "failed" : "running", 2);
    const after = task(action === "retry" ? "queued" : "canceled", 3);
    await f.snapshot(before);
    const write = f.ctl.action(before.id, action);
    f.ctl.pause();
    const atRead = f.ctl.revision();
    await f.ctl.action(before.id,action);
    assert.equal(f.writes.length,1);
    assert.match(f.ctl.html(before), /disabled/);
    f.writes[0].resolve({ job: after });
    await write;
    assert.equal(f.timers.size,0);
    assert.equal(await f.ctl.load(scope,Promise.resolve({ jobs:[before] }),()=>true,atRead),false);
    assert.equal(await f.snapshot(after),true);
    assert.equal(f.displayed().status,after.status);
    assert.equal(f.writes.length,1);
    assert.equal(f.timers.size,action === "retry" ? 1 : 0);
  }
});

test("a late acceptance cannot restart a paused poll and a stale callback cannot poll a new visit", async t => {
  const f = fixture(t);
  await f.snapshot(task("running", 2));
  const [old] = f.timers;
  f.ctl.pause();
  f.ctl.accept(scope, task("running", 3));
  assert.equal(f.timers.size,0);
  assert.equal(f.displayed().revision,3);
  await f.snapshot(task("running", 4));
  f.reads.push({jobs:[]});
  old();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.reads.length,1);
  assert.equal(f.timers.size,1);
  assert.equal(f.displayed().revision,4);
});

test("a paused task only accepts an explicit stop for the visible owner and chat", async t => {
  let chat = scope, visible = false, posts = 0, uncertain = 0;
  const stop = deferred();
  const ctl = require("../public/study-tasks").create({
    getContext:()=>chat, visible:()=>visible, onUncertain:()=>uncertain++,
    request:async () => {
      posts++;
      if (posts===1) throw new Error("offline");
      if (posts===2) return {job:{...task("canceled",3),id:"wrong"}};
      return stop.promise;
    }
  });
  t.after(()=>ctl.clear());
  visible = true;
  await ctl.load(scope,Promise.resolve({jobs:[task("running",2)]}));
  ctl.pause();
  visible = false;
  await ctl.action("task_one","cancel");
  visible = true;
  for (chat of [{...scope,userId:"bob"},{...scope,courseId:"other"},{...scope,conversationId:"other"}]) {
    await ctl.action("task_one","cancel");
  }
  chat = scope;
  await ctl.action("task_one","retry");
  assert.equal(posts,0);
  await assert.rejects(ctl.action("task_one","cancel"),/offline/);
  await ctl.action("task_one","cancel");
  assert.equal(uncertain,2);
  assert.equal(ctl.active().revision,2);
  const write = ctl.action("task_one","cancel");
  chat = {...scope,userId:"bob"};
  const other = task("running",6);
  await ctl.load(chat,Promise.resolve({jobs:[other]}));
  stop.resolve({job:task("canceled",7)});
  await write;
  assert.equal(ctl.active().revision,6);
  assert.equal(posts,3);
});
