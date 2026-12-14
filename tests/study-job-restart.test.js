"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");

if (process.argv[2] === "--review-worker") {
  worker(process.argv[3], process.argv[4]).catch(error => { console.error(error); process.exitCode = 1; });
} else {
  for (const mode of ["shutdown", "crash"]) {
    require("node:test")("A new process must review the same private answers after " + mode, async t => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-restart-"));
      t.after(() => fs.rm(dir, { recursive: true, force: true }));
      for (const phase of [mode, "resume"]) {
        const run = spawnSync(process.execPath, [__filename, "--review-worker", phase, dir], {
          encoding: "utf8", timeout: 25000, cwd: dir,
          env: { NODE_ENV: "test", STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true",
            LOCAL_DB_FILE: path.join(dir, "db.json") }
        });
        assert.equal(run.status, phase === "crash" ? 89 : 0, run.stderr || String(run.error));
      }
    });
  }
}

async function worker(phase, dir) {
  global.fetch = () => { throw Error("Unexpected network request"); };
  const { StudyBridgeDatabase } = require("../lib/database");
  const { createStudyJobs } = require("../lib/study-jobs");
  const { createStudyIndex } = require("../lib/study-index");
  const { createAiCosts } = require("../lib/ai-costs");
  const { createAiUsage, cost } = require("../lib/ai-usage");
  const db = new StudyBridgeDatabase();
  assert.equal(db.mode, "local");
  assert.equal(db.local.file, path.join(dir, "db.json"));

  const userId = "student", courseId = "econ", conversationId = "default";
  const ids = Array.from({ length: 10 }, (_, i) => "q" + (i + 1));
  const paper = { id: "doc:paper", name: "Paper.txt", kind: "text",
    text: ids.map((_, i) => (i + 1) + ". Explain opportunity cost.").join("\n") };
  const tokens = {
    plan: { input_tokens: 1000, output_tokens: 200 },
    answer: { input_tokens: 1500, output_tokens: 800 },
    verify: { input_tokens: 2000, output_tokens: 200 }
  };
  const trace = [];
  let held;
  // Intercept the provider only. Every call still passes through both real ledgers.
  const costs = createAiCosts({ db, request: async (url, options) => {
    const { input } = JSON.parse(options.body);
    const req = JSON.parse(input[1].content);
    const step = req.proposedAnswers ? "verify" : req.evidence ? "answer" : "plan";
    const questions = req.proposedAnswers || req.questions;
    const keys = questions.map(q => q.id);
    if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: tokens[step].input_tokens });
    trace.push([step, keys]);
    if (step === "verify" && keys.includes("q6")) {
      held = req;
      if (phase !== "resume") await delay(30000, undefined, { signal: options.signal });
    }
    const value = step === "plan" ? { questions: keys.map(id => ({ id, queries: ["cost"], dependsOn: [] })) }
      : step === "verify" ? { checks: keys.map(id => ({ id, valid: true })) }
      : { answers: questions.map(q => ({ id: q.id, parts: q.parts.map(id => ({
        id, status: "done", basis: "general", text: "Answer_" + q.id + "_end", sources: []
      })) })) };
    return Response.json({ output_text: JSON.stringify(value), usage: tokens[step] });
  } });
  const usage = createAiUsage({ db, request: (url, options, estimate) => costs.fetch(url, options, {
    ...estimate, ...usage.context.getStore(), payer: "user", source: "study"
  }) });
  const provide = model => async (input, _files, signal) => {
    const response = await usage.fetch("https://api.openai.com/v1/responses", {
      method: "POST", signal, body: JSON.stringify({ input, model, max_output_tokens: 2048 })
    });
    return (await response.json()).output_text;
  };
  const jobs = createStudyJobs({
    db, index: createStudyIndex({ db }), tickMs: 20, batchTimeoutMs: 4000, leaseMs: 500,
    learningInstruction: () => "", loadSources: async () => [paper],
    plan: provide("gpt-6-luna"), answer: provide("gpt-6.2-sol"), verify: provide("gpt-6.2-sol"),
    observe: (job, work) => usage.runOperation(userId, job.id, work),
    saveQuestion: q => db.saveStudyMessage({ userId, courseId, conversationId, role: "user",
      content: q.message, id: q.messageId, studyJobId: q.studyJobId, createdAt: q.createdAt }),
    finalize: (job, content) => db.saveStudyMessage({ userId, courseId, conversationId, role: "assistant",
      content, id: job.assistantId, studyJobId: job.id, createdAt: new Date().toISOString() })
  });
  const read = async () => {
    const tasks = await db.listStudyJobs(userId, courseId, conversationId);
    assert.equal(tasks.length, 1);
    return tasks[0];
  };
  const messages = () => db.listMessages(userId, courseId, 100, conversationId);
  const checkPrivate = async () => {
    const view = await jobs.publicJob(await read());
    assert.equal(view.completed, 5);
    assert.deepEqual((await messages()).map(m => m.role), ["user"]);
    for (const [i, id] of ids.entries()) assert.equal(JSON.stringify(view).includes("Answer_" + id + "_end"), i < 5);
  };
  const saved = path.join(dir, "review.json");
  if (phase !== "resume") {
    const user = await db.createUser({ id: userId, email: "test@example.test", profile: { sbId: "student0" } });
    const course = await db.createCourse({ id: courseId, userId, name: "Economics" });
    const context = { user, course, conversationId, message: "Solve all questions in Paper.txt", mode: "guided", attachments: [] };
    // Reserve one slot to ensure the first five are committed before the second review starts.
    assert.ok(await db.studySlot(1, "reserved", Date.now() + 90000, true));
    await jobs.create(context, jobs.detectSet({ ...context, sources: [paper] }), "review-restart");
    jobs.start();
    while (!held) await delay(10);
    await checkPrivate();
    const first = ids.slice(0, 5), second = ids.slice(5);
    assert.deepEqual(trace, [["plan", ids], ["answer", first], ["verify", first], ["answer", second], ["verify", second]]);
    await fs.writeFile(saved, JSON.stringify(held));
    if (phase === "crash") process.exit(89); // No stop hooks; let the next process recover the lease.
    await jobs.stop();
    return;
  }
  await checkPrivate();
  jobs.start();
  while (true) {
    const job = await read();
    if (job.status === "completed") break;
    assert.equal(job.status, "running", job.error || "Unexpected job state after restart");
    await delay(15);
  }
  await jobs.stop();
  assert.deepEqual(trace, [["verify", ids.slice(5)]], "Resume must review the draft without regenerating it");
  assert.deepEqual(held, JSON.parse(await fs.readFile(saved, "utf8")));
  const final = await read();
  assert.equal((await jobs.publicJob(final)).completed, 10);
  const published = await messages();
  assert.deepEqual(published.map(m => m.role), ["user", "assistant"]);
  for (const id of ids) assert.ok(published[1].content.includes("Answer_" + id + "_end"));
  const dates = [...new Set([final.createdAt, new Date().toISOString()].map(d => d.slice(0, 10)))];
  const rows = await db.listAiCosts(dates);
  assert.equal(rows.length, 6);
  assert.ok(rows.every(r => r.operationId === final.id && r.userId === userId));
  const unknown = rows.filter(r => r.status === "unknown");
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].reason, "interrupted");
  assert.equal(unknown[0].amountMicros, null);
  assert.ok(unknown[0].estimateMicros > 0);
  assert.equal(rows.filter(r => r.status === "calculated").length, 5);
  const known = cost("gpt-6-luna", { usage: tokens.plan })
    + 2 * (cost("gpt-6.2-sol", { usage: tokens.answer }) + cost("gpt-6.2-sol", { usage: tokens.verify }));
  assert.equal(rows.filter(r => r.status === "calculated").reduce((sum, r) => sum + r.amountMicros, 0), known);
  const account = await usage.status(userId);
  assert.equal(account.usedUsd, known / 1e6);
  assert.equal(account.pendingUsd, 0);
  let exposure = 0;
  for (const day of dates) {
    const guard = await db.getAiCostControl("guard:" + day);
    assert.deepEqual(Object.keys(guard?.holds || {}), []);
    exposure += Object.values(guard?.userSpent || {}).reduce((n, value) => n + value, 0);
  }
  assert.equal(exposure, known + unknown[0].estimateMicros);
}
