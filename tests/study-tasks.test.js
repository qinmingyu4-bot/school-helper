const { test } = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../public/study-tasks");
const scope = { userId: "alice", courseId: "math", conversationId: "default" };
const job = { id: "task_one", messageId: "question", assistantId: "answer", status: "running", completed: 5, total: 20, content: "First five answers", revision: 2 };
test("task restoration discards old-account/course responses and merges one ordered assistant", async () => {
  let context = { ...scope }, resolveOld;
  const controller = create({ getContext: () => context, request: () => new Promise((resolve) => { resolveOld = resolve; }) });
  const pending = controller.load(context);
  context = { ...scope, userId: "bob" }; controller.clear(); resolveOld({ jobs: [job] }); await pending;
  assert.ok(!controller.active());
  assert.deepEqual(controller.mergeMessages([{ id: "question" }]), [{ id: "question" }]);
  controller.clear(); context = { ...scope }; controller.accept(scope, job);
  const messages = controller.mergeMessages([{ id: "question", role: "user" }, { id: "later", role: "user" }]);
  assert.deepEqual(messages.map((item) => item.id), ["question", "answer", "later"]);
  assert.equal(controller.mergeMessages(messages).length, 3);
  controller.accept(scope, { ...job, status: "completed", completed: 20, revision: 3, content: "All twenty answers" });
  assert.equal(controller.mergeMessages(messages)[1].content, "All twenty answers");
  const coverage = "\n\n---\n已完成 20/20 题。本次清单中的题目与小问已完成。";
  const saved = controller.mergeMessages([{ id: "question" }, { id: "answer", content: "Saved answer" + coverage }]);
  assert.equal(saved[1].content, "All twenty answers" + coverage);
  controller.clear();
});
test("task actions deduplicate clicks, retain scoped state, escape errors and restore failed polling", async () => {
  let resolveAction, calls = 0, fail = false;
  const controller = create({ getContext: () => scope, request: async (url, options) => {
    if (options) { calls++; return new Promise((resolve) => { resolveAction = resolve; }); }
    if (fail) throw Error("network");
    return { jobs: [job] };
  } });
  await controller.load(scope);
  const first = controller.action(job.id, "cancel"); await controller.action(job.id, "cancel");
  assert.equal(calls, 1); assert.match(controller.html(job), /disabled/);
  resolveAction({ job: { ...job, status: "canceled" } }); await first;
  assert.equal(controller.active(), undefined);
  assert.match(controller.html({ ...job, error: "<img onerror=bad()>" }), /&lt;img/);
  fail = true; await controller.load(scope); assert.match(controller.html(job), /后台任务仍在继续/);
  fail = false; await controller.load(scope); assert.doesNotMatch(controller.html(job), /进度暂时无法更新/);
  controller.clear();
});

test("unreadable-only and mixed failures keep actionable recovery entries with the original question context", () => {
  let context = { ...scope };
  const controller = create({ getContext: () => context, request: async () => ({ jobs: [] }) });
  const waiting = { ...job, status: "needs_input", remaining: ["3(b)"], batches: [{ status: "done" }] };
  controller.accept(scope, waiting);
  assert.match(controller.html(waiting), /study-task-supplement/);
  assert.doesNotMatch(controller.html(waiting), /study-task-retry/);
  const mixed = { ...waiting, status: "partial", batches: [{ status: "failed" }] };
  assert.match(controller.html(mixed), /study-task-retry/); assert.match(controller.html(mixed), /study-task-supplement/);
  assert.match(controller.html({ ...mixed, status: "needs_input" }), /study-task-retry/, "Retained older mixed-status jobs also recover");
  const draft = controller.supplement(job.id, [{ id: job.messageId, content: "Solve this paper", attachments: [{ name: "exam.txt" }] }]);
  assert.match(draft, /3\(b\)/); assert.match(draft, /exam.txt/); assert.match(draft, /不要猜答案/);
  context = { ...scope, conversationId: "other" }; assert.equal(controller.supplement(job.id), "");
  assert.doesNotMatch(controller.html({ ...job, status: "completed" }), /study-task-(?:retry|supplement)/);
  controller.clear();
});

test("prefetched task snapshots retain scope guards and normal polling without duplicate initial reads", async () => {
  let context = { ...scope }, requests = 0, finish;
  const controller = create({ getContext: () => context, request: async () => { requests++; return { jobs: [] }; } });
  await controller.load(scope, Promise.resolve({ jobs: [{ ...job, status: "completed" }] }));
  assert.equal(requests, 0);
  assert.equal(controller.mergeMessages([{ id: "question" }])[1].content, job.content);
  const loading = controller.load(scope, new Promise(resolve => { finish = resolve; }));
  context = { ...scope, courseId: "other" };
  finish({ jobs: [job] }); await loading;
  assert.equal(controller.active(), null);
  controller.clear(); context = { ...scope };
  await controller.load(scope, Promise.resolve({ error: new Error("Offline") }));
  assert.match(controller.html(job), /进度暂时无法更新/);
  assert.equal(requests, 0);
  await controller.load(scope);
  assert.equal(requests, 1);
  controller.clear();
});

test("invalid snapshots never turn a known running task into an empty queue",async()=>{
  const ctl=create({getContext:()=>scope});
  try {
    assert.equal(await ctl.load(scope,Promise.resolve({jobs:[job]})),true);
    for(const data of [null, {}, {jobs:{}}, {jobs:[null]}, {jobs:[{id:"task",status:"unknown"}]}, {jobs:[{}]}, {jobs:[{...job,conversationId:"other"}]}]){
      assert.equal(await ctl.load(scope,Promise.resolve(data)),false);
      assert.equal(ctl.active().id,job.id);
    }
    assert.equal(await ctl.load(scope,Promise.resolve({jobs:[]})),true);
    assert.ok(!ctl.active());
  } finally {ctl.clear();}
});

test("a job accepted after a status read began survives late empty snapshots",async()=>{
  for (const duringHistory of [true,false]) {
    const ctl=create({getContext:()=>scope});
    try {
      let resolve;
      const pending=new Promise(done=>{resolve=done;});
      const revision=ctl.revision();
      if (duringHistory) ctl.accept(scope,job);
      const load=ctl.load(scope,pending,()=>true,revision);
      if (!duringHistory) ctl.accept(scope,job);
      resolve({jobs:[]});
      assert.equal(await load,false);
      assert.equal(ctl.active().id,job.id);
    } finally {ctl.clear();}
  }
});

test("retry in flight across re-entry is rechecked with a single GET, never another POST",async()=>{
  let resolve,writes=0,reads=0;
  const ctl=create({getContext:()=>scope,request:async (path,options)=>{
    if(options?.method==="POST") { writes++; return new Promise(done=>{resolve=done;}); }
    reads++;
    return {jobs:[{...job,status:"queued"}]};
  }});
  try {
    const old={jobs:[{...job,status:"failed"}]};
    await ctl.load(scope,Promise.resolve(old));
    const retry=ctl.action(job.id,"retry");
    await ctl.load(scope,Promise.resolve(old));
    assert.equal(ctl.retrying(),true);
    await ctl.action(job.id,"retry");
    resolve({job:{...job,status:"queued"}});
    await retry;
    assert.equal(ctl.retrying(),false);
    assert.equal(ctl.active().status,"queued");
    assert.deepEqual([writes,reads],[1,1]);
  } finally {ctl.clear();}
});

test("a task with mismatching owner or course cannot replace a known task on load or acceptance",async t=>{
  const controller = create({getContext:()=>scope, request:()=>assert.fail("unexpected request")});
  t.after(()=>controller.clear());
  controller.accept(scope, job);
  for (const fields of [{userId:"other"},{courseId:"other"},{conversationId:"other"}]) {
    const wrong = {...job, ...fields,revision:3,status:"completed"};
    assert.equal(await controller.load(scope, Promise.resolve({jobs:[wrong]})),false);
    controller.accept(scope,wrong);
    assert.equal(controller.active()?.revision,job.revision);
  }
});

test("a task action identifies the displayed retry even after another tab advances", async () => {
  for (const retryGeneration of [0, 1, undefined]) {
    const snapshot = { ...job, retryGeneration };
    const sent = [];
    const controller = create({ getContext: () => scope, request: async (_, options) => {
      sent.push(options.body);
      return { job: { ...snapshot, status: "canceled", revision: 3 } };
    } });
    try {
      await controller.load(scope, { jobs: [snapshot] });
      await controller.action(job.id, "cancel");
      assert.deepEqual(sent, [{ action: "cancel", ...(retryGeneration == null ? {} : { retryGeneration }) }]);
    } finally { controller.clear(); }
  }
});
