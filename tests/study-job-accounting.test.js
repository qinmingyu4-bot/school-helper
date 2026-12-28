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
const { createAiUsage, cost } = require("../lib/ai-usage");
const { createAiCosts } = require("../lib/ai-costs");
const { attempt } = require("../lib/study-recovery");

const owner = "student", courseId = "math", conversationId = "default";
const day = () => new Date().toISOString().slice(0, 10);
const ids = Array.from({ length: 10 }, (_, i) => "q" + (i + 1));
async function until(check) {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(8);
  }
  throw Error("Study accounting fixture did not settle");
}

for (const scenario of ["normal", "timeout", "cancel", "restart", "partial"]) {
  test("Study ledger and independent review across " + scenario, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-cost-test-"));
    const file = path.join(dir, "state.json");
    const start = day(), dates = () => [...new Set([start, day()])];
    const trace = [], attempts = new Map(), snapshots = [];
    let db, jobs, usage, costs, paused, retrying = false;
    const open = () => {
      db = new StudyBridgeDatabase();
      db.dynamo = null;
      db.local.file = file;
      costs = createAiCosts({ db, env: {}, request: transport });
      usage = createAiUsage({ db, request: (url, options, estimate) => costs.fetch(url, options, {
        ...estimate, ...usage.context.getStore(), payer: "user", source: "study", trigger: "background"
      }) });
      jobs = createStudyJobs({
        db, tickMs: 10, batchTimeoutMs: scenario === "timeout" ? 1500 : 15000,
        index: createStudyIndex({ db }), learningInstruction: () => "",
        loadSources: async () => (await db.listDocuments(owner, courseId)).map(doc => ({
          id: "doc:" + doc.id, name: doc.title, text: doc.text, kind: "text", sourcePages: []
        })),
        saveQuestion: q => db.saveStudyMessage({ id: q.messageId, userId: owner, courseId, conversationId,
          role: "user", content: q.message, studyJobId: q.studyJobId, createdAt: q.createdAt }),
        finalize: (job, content) => db.saveStudyMessage({ id: job.assistantId, userId: owner, courseId, conversationId,
          role: "assistant", content, studyJobId: job.id, createdAt: new Date(Date.parse(job.createdAt) + 1).toISOString() }),
        observe: (job, work) => usage.runOperation(job.userId, job.id, work),
        plan: provide("gpt-6-luna"), answer: provide("gpt-6.2-sol"), verify: provide("gpt-6.2-sol")
      });
    };
    // The injected transport handles both counting and model calls. No network or keys.
    const provide = model => async (input, _files, signal) => {
      const response = await usage.fetch("https://api.openai.com/v1/responses", {
        method: "POST", signal, body: JSON.stringify({ input, model, max_output_tokens: 2048 })
      });
      return (await response.json()).output_text;
    };
    async function transport(url, options) {
      const { input, model } = JSON.parse(options.body);
      const req = JSON.parse(input[1].content);
      const phase = req.proposedAnswers ? "verify" : req.evidence ? "answer" : "plan";
      const questions = req.proposedAnswers || req.questions;
      const keys = questions.map(q => q.id);
      const tokens = {
        plan: { input_tokens: 1000, output_tokens: 200 },
        answer: { input_tokens: 500 + 200 * keys.length, output_tokens: 160 * keys.length },
        verify: { input_tokens: 500 + 300 * keys.length, output_tokens: 40 * keys.length }
      }[phase];
      if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: tokens.input_tokens });
      const { token, retry } = attempt.getStore();
      const op = usage.context.getStore().operationId;
      // A durable, distinct cost row must exist before every dispatch, even on abort.
      const pending = (await db.listAiCosts(dates())).filter(r => r.studyToken === token && r.status === "pending");
      assert.equal(pending.length, 1);
      assert.equal(pending[0].operationId, op);
      if (!attempts.has(token)) attempts.set(token, attempts.size + 1);
      const call = { row: pending[0].id, attempt: attempts.get(token), phase, keys, retry, amount: null };
      trace.push(call);
      if (!paused && phase === "verify" && keys.includes("q6") && ["timeout", "cancel", "restart"].includes(scenario)) {
        paused = call;
        await delay(30000, undefined, { signal: options.signal });
        throw Error("Expected interruption");
      }
      const result = phase === "plan" ? { questions: keys.map(id => ({ id, queries: ["math"], dependsOn: [] })) }
        : phase === "verify" ? { checks: keys.map(id => ({ id, valid: scenario !== "partial" || id !== "q8" || retrying })) }
        : { answers: questions.map(q => ({ id: q.id, parts: q.parts.map(id => ({
          id, status: "done", basis: "general", text: "Solution_" + q.id + "_end", sources: []
        })) })) };
      call.amount = cost(model, { usage: tokens });
      return Response.json({ output_text: JSON.stringify(result), usage: tokens });
    }
    open();
    t.after(async () => { await jobs.stop(); await fs.rm(dir, { recursive: true, force: true }); });
    const user = await db.createUser({ id: owner, email: "ledger@example.test", profile: { sbId: "student0" } });
    const course = await db.createCourse({ id: courseId, userId: owner, name: "Math" });
    const text = ids.map((_, i) => (i + 1) + ". Explain the method.").join("\n");
    await db.createDocument({ id: "set", userId: owner, courseId, title: "Exercises.txt", text });
    const context = { user, course, conversationId, message: "Solve all questions in Exercises.txt", mode: "guided", attachments: [] };
    const detected = jobs.detectSet({ ...context, sources: [{ id: "doc:set", kind: "text", name: "Exercises.txt", text }] });
    // Make the first five verified results durable before interrupting the second review.
    assert.ok(await db.studySlot(1, "reserved", Date.now() + 90000, true));
    const task = await jobs.create(context, detected, "ledger-" + scenario);
    const alias = "alias-" + scenario;
    assert.equal((await jobs.create(context, detected, alias)).id, task.id);
    const read = () => db.getStudyJob(owner, courseId, task.id);
    const waitStatus = status => until(async () => (await read()).status === status);
    const checkProgress = async (expected, missing) => {
      const view = await jobs.publicJob(await read());
      assert.equal(view.completed, expected);
      assert.equal(view.remaining.length, 10 - expected);
      for (const id of ids) assert.equal(view.content.includes("Solution_" + id + "_end"), !missing.includes(id), id);
      snapshots.push({ status: view.status, completed: view.completed, missing });
    };
    const drained = () => until(async () => {
      if ((await usage.status(owner)).pendingUsd) return false;
      return (await db.listAiCosts(dates())).every(r => r.status !== "pending");
    });
    jobs.start();
    if (["timeout", "cancel", "restart"].includes(scenario)) {
      await until(() => paused);
      await checkProgress(5, ids.slice(5));
      assert.ok((await usage.status(owner)).pendingUsd > 0);
      if (scenario === "cancel") await jobs.cancel(await read());
      if (scenario === "restart") {
        await jobs.stop();
        await drained();
        open();
        await checkProgress(5, ids.slice(5));
        jobs.start();
      }
    }
    if (scenario === "partial") {
      await waitStatus("partial");
      await checkProgress(9, ["q8"]);
      const saved = await db.listMessages(owner, courseId, Infinity, conversationId);
      assert.ok(!saved.some(m => m.content.includes("Solution_q8_end")));
      retrying = true;
      await jobs.retry(await read());
    }
    await waitStatus(scenario === "cancel" ? "canceled" : "completed");
    await drained();
    await jobs.stop();
    await checkProgress(scenario === "cancel" ? 5 : 10, scenario === "cancel" ? ids.slice(5) : []);
    // A late repeat of an accepted secondary ID must not add usage, new
    // reservations, or duplicate cost rows after a process restart.
    const priorUsage = await db.getAiUsage(owner);
    const priorCosts = await db.listAiCosts(dates());
    open();
    assert.equal((await jobs.create(context, detected, alias)).id, task.id);
    assert.deepEqual(await db.getAiUsage(owner), priorUsage);
    assert.deepEqual(await db.listAiCosts(dates()), priorCosts);
    await jobs.stop();
    const messages = await db.listMessages(owner, courseId, Infinity, conversationId);
    const published = messages.filter(m => m.role === "assistant");
    assert.equal(published.length, scenario === "cancel" ? 0 : 1);
    if (published.length) assert.ok(published[0].content.includes("已完成 10/10"));
    const rows = await db.listAiCosts(dates());
    assert.equal(new Set(trace.map(x => x.row)).size, trace.length);
    assert.equal(rows.length, trace.length);
    assert.equal(trace.length, { normal: 5, timeout: 6, cancel: 5, restart: 6, partial: 9 }[scenario]);
    let known = 0, estimate = 0;
    for (const call of trace) {
      const row = rows.find(r => r.id === call.row);
      assert.equal(row.userId, owner);
      assert.equal(row.operationId, task.id);
      assert.equal(attempts.get(row.studyToken), call.attempt);
      assert.equal(row.studyRetry, call.retry);
      call.kind = row.studyAttemptKind;
      call.batchId = row.studyBatchId;
      assert.equal(call.batchId, call.phase === "plan" ? "plan" : call.keys.includes("q1") ? "b1" : "b2");
      assert.equal(row.amountMicros, call.amount);
      if (call === paused) {
        assert.equal(row.status, "unknown");
        assert.equal(row.reason, "interrupted");
        assert.ok(row.estimateMicros > 0);
        estimate += row.estimateMicros;
      } else {
        assert.equal(row.status, "calculated");
        assert.ok(call.amount > 0);
        known += call.amount;
      }
    }
    for (const id of ids) {
      const calls = trace.filter(c => c.keys.includes(id));
      const solves = scenario === "partial" && id === "q8" ? 3 : 1;
      assert.equal(calls.filter(c => c.phase === "answer").length, solves, id);
      assert.equal(calls.filter(c => c.phase === "verify").length, solves + Number(["timeout", "restart"].includes(scenario) && ids.slice(5).includes(id)), id);
    }
    const account = await usage.status(owner);
    const report = await costs.report(start, day(), owner);
    // Derive expectations from the scenario and dispatch order, independently of the attempt context.
    const tail = scenario === "partial" ? ["automatic", "automatic", "manual", "manual"]
      : ["restart", "timeout"].includes(scenario) ? ["automatic"] : [];
    assert.deepEqual(trace.map(c => c.kind), [...Array(5).fill("initial"), ...tail]);
    assert.deepEqual(trace.map(c => c.retry), [...Array(5).fill(false), ...tail.map(() => true)]);
    const totals = report.studyRecovery;
    assert.equal(totals.retries, tail.length);
    assert.equal(totals.manualRetries, scenario === "partial" ? 2 : 0);
    assert.equal(totals.automaticRetries, tail.length - totals.manualRetries);
    assert.equal(totals.unclassifiedRetries, 0);
    assert.equal(totals.retryUsd, trace.slice(5).reduce((sum, call) => sum + call.amount, 0) / 1e6);
    assert.equal(report.requests, trace.length);
    const periods = Object.values((await db.getAiUsage(owner)).periods);
    assert.equal(periods.reduce((n, p) => n + (p.operations?.[task.id]?.used || 0), 0), known);
    assert.equal(account.pendingUsd, 0);
    assert.equal(report.calculatedUsd, known / 1e6);
    assert.equal(report.unknownRequests, paused ? 1 : 0);
    assert.equal(report.estimatedUsd, estimate / 1e6);
    assert.equal(report.pendingRequests, 0);
    let budget = 0;
    for (const d of dates()) {
      const state = await db.getAiCostControl("guard:" + d);
      assert.equal(Object.keys(state?.holds || {}).length, 0);
      budget += Object.values(state?.userSpent || {}).reduce((n, value) => n + value, 0);
    }
    assert.equal(budget, known + estimate);
    if (process.env.STUDY_TEST_TRACE === "1") t.diagnostic("SB08 " + JSON.stringify({
      scenario, retryTotals: totals, task: task.id, snapshots, calls: trace, known, estimate, unknown: report.unknownRequests,
      budget, endPending: account.pendingUsd, replies: published.length
    }));
  });
}
