"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { createStudyIndex } = require("../lib/study-index");
const { createStudyJobs } = require("../lib/study-jobs");

const scope = { userId: "student", courseId: "econ", conversationId: "default" };
const ids = Array.from({ length: 20 }, (_, i) => "q" + (i + 1));
const paper = { id: "doc:paper", kind: "text", name: "Exercises.txt",
  text: ids.map((_, i) => (i + 1) + ". Explain opportunity cost.").join("\n") };

for (const phase of ["answer", "review"]) {
  test("Cancel during " + phase + " of questions 16–20, reopen and explicitly resume", async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-cancel-"));
    const calls = { plan: 0, answer: [], review: [] };
    let paused, db, jobs;

    async function record(stage, questions, signal) {
      const keys = questions.map(q => q.id);
      calls[stage].push(...keys);
      if (!paused && phase === stage && keys.includes("q16")) {
        paused = signal;
        // Hold the actual provider call until the user's cancel action reaches it.
        await delay(30000, undefined, { signal });
        throw Error("The study request was not canceled");
      }
    }

    function open() {
      db = new StudyBridgeDatabase();
      db.dynamo = null;
      db.local.file = path.join(dir, "db.json");
      jobs = createStudyJobs({
        db, index: createStudyIndex({ db }), loadSources: async () => [paper], learningInstruction: () => "",
        saveQuestion: q => db.saveStudyMessage({ ...scope, id: q.messageId, studyJobId: q.studyJobId,
          role: "user", content: q.message, createdAt: q.createdAt }),
        finalize: (job, content) => db.saveStudyMessage({ ...scope, id: job.assistantId, studyJobId: job.id,
          role: "assistant", content, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() }),
        plan: async messages => {
          calls.plan++;
          return JSON.stringify({ questions: JSON.parse(messages[1].content).questions });
        },
        answer: async (messages, files, signal) => {
          const { questions } = JSON.parse(messages[1].content);
          await record("answer", questions, signal);
          return JSON.stringify({ answers: questions.map(q => ({ id: q.id, parts: q.parts.map(id => ({
            id, basis: "general", status: "done", text: "Solved_" + q.id + "_end", sources: []
          })) })) });
        },
        verify: async (messages, files, signal) => {
          const { proposedAnswers } = JSON.parse(messages[1].content);
          await record("review", proposedAnswers, signal);
          return JSON.stringify({ checks: proposedAnswers.map(({ id }) => ({ id, valid: true })) });
        }
      });
    }

    async function runUntil(check) {
      const deadline = Date.now() + 15000;
      while (!await check()) {
        assert.ok(Date.now() < deadline, "Study worker did not reach expected state");
        await jobs.tick();
        await delay(5);
      }
    }

    open();
    t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
    const course = await db.createCourse({ userId: scope.userId, id: scope.courseId, name: "Economics" });
    const context = { user: { id: scope.userId }, course, conversationId: scope.conversationId,
      message: "Solve all questions in Exercises.txt", mode: "guided", attachments: [] };
    // Serialize the four batches so all 15 earlier answers are durable when q16 starts.
    assert.ok(await db.studySlot(1, "reserved", Date.now() + 90000, true));
    const job = await jobs.create(context, jobs.detectSet({ ...context, sources: [paper] }), "cancel-" + phase);
    const read = () => jobs.get(scope.userId, scope.courseId, job.id);
    const view = async () => jobs.publicJob(await read());
    const replies = async () => (await db.listMessages(scope.userId, scope.courseId, Infinity, scope.conversationId))
      .filter(m => m.role === "assistant");

    await runUntil(() => paused);
    const first = await view();
    assert.equal(first.completed, 15);
    assert.deepEqual(first.remaining, ["16", "17", "18", "19", "20"]);
    for (const [i, id] of ids.entries()) assert.equal(first.content.includes("Solved_" + id + "_end"), i < 15);
    await jobs.cancel(await read());
    assert.ok(paused.aborted);
    await jobs.stop();
    assert.ok(await db.studySlot(1, "reserved", 0));

    const canceled = await read();
    assert.equal(canceled.status, "canceled");
    assert.ok(canceled.batches.every(batch => batch.status !== "running"));
    assert.equal((await view()).content, first.content);
    assert.deepEqual(calls.answer, ids);
    assert.deepEqual(calls.review, phase === "answer" ? ids.slice(0, 15) : ids);

    calls.answer.length = calls.review.length = 0;
    open();
    await jobs.tick();
    assert.deepEqual(await db.pendingStudyJobs(), []);
    assert.deepEqual(await read(), canceled);
    assert.deepEqual(await replies(), []);
    assert.deepEqual(calls, { plan: 1, answer: [], review: [] });

    await jobs.retry(await read());
    await runUntil(async () => !(await db.pendingStudyJobs()).length);
    const done = await view();
    assert.equal(done.status, "completed");
    assert.equal(done.completed, 20);
    assert.equal(calls.plan, 1);
    // A canceled review already has a private draft. Only review it again.
    assert.deepEqual(calls.answer, phase === "answer" ? ids.slice(15) : []);
    assert.deepEqual(calls.review, ids.slice(15));
    const published = await replies();
    assert.equal(published.length, 1);
    for (const id of ids) assert.ok(published[0].content.includes("Solved_" + id + "_end"));
  });
}

test("cancel after dispatch but before a controller exists never starts the provider", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"study-before-start-"));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir,"db.json");
  const course = await db.createCourse({userId:scope.userId,id:scope.courseId,name:"Economics"});
  let canceled=false, calls=0;
  const jobs = createStudyJobs({
    db, index:createStudyIndex({db}), loadSources:async()=>[paper],learningInstruction:()=>"",
    saveQuestion:q=>db.saveStudyMessage({...scope,id:q.messageId,studyJobId:q.studyJobId,
      role:"user",content:q.message,createdAt:q.createdAt}),
    observe:async(job,work)=>{
      if(job.status==="planning" && !canceled) {
        await jobs.cancel(job);
        canceled=true;
      }
      return work();
    },
    plan:async()=>{ calls++; throw Error("provider reached"); }
  });
  t.after(async()=>{await jobs.stop();await fs.rm(dir,{recursive:true,force:true});});
  const context={user:{id:scope.userId},course,conversationId:scope.conversationId,
    message:"Solve all questions in Exercises.txt",mode:"guided",attachments:[]};
  const job=await jobs.create(context,jobs.detectSet({...context,sources:[paper]}),"before-provider");
  const deadline=Date.now()+8000;
  while(!canceled || !await jobs.drained(new Set())) {
    assert.ok(Date.now()<deadline,"cancel did not settle");
    if(!canceled) await jobs.tick();
    await delay(5);
  }
  const saved=await jobs.get(scope.userId,scope.courseId,job.id);
  assert.equal(calls,0);
  assert.equal(saved.status,"canceled");
  assert.equal(saved.planToken,undefined);
  assert.equal(saved.leaseUntil,undefined);
});

test("an old worker cannot publish even a transient review draft after cancellation", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-draft-guard-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  await db.createCourse({ id: scope.courseId, userId: scope.userId });
  const batch = { id: "b", status: "running", token: "before", questionIds: ["q1"] };
  const active = await db.saveStudyJob({ ...scope, id: "task", status: "running", batches: [batch] });
  await db.saveStudyJob({ ...active, status: "canceled" }, active.revision);
  const write = db.writeMaterial.bind(db);
  let writes = 0;
  db.writeMaterial = async (...args) => { const result = await write(...args); writes++; return result; };
  const drafts = require("../lib/study-review-draft");
  await assert.rejects(drafts.save(db, active, batch, [], "key", "draft", new AbortController().signal),
    { code: "StudyClaimLost" });
  assert.equal(writes, 0);
});
