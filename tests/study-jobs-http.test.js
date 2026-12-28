const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");

function checkJobTrace(logs, accepted, duplicate, jobCosts, cookie) {
  const raw = logs.flat().join("\n");
  for (const value of ["THINKING_HIGH", "Explain opportunity cost", "COURSE_EVIDENCE", "FOREIGN_CHAT",
    "20-questions.txt", "@example.test", "Task-HTTP-Test-2026!", "task-http-test-only", "http-request-0001",
    cookie.split("=")[1], ...jobCosts.map(row => row.studyToken)]) {
    assert.ok(value && !raw.includes(value), "Private input or internal token appeared in server logs");
  }
  const jobId = accepted.data.job.id;
  const [first, resumed] = logs.map(lines => lines.filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line)).filter(event => event.jobId === jobId));
  const duration = ms => Number.isFinite(ms) && ms >= 0;
  const seen = new Set();
  for (const [events, response] of [[first, accepted], [resumed, duplicate]]) {
    assert.ok(response.requestId && !seen.has(response.requestId));
    seen.add(response.requestId);
    const requests = events.filter(e => e.event === "request" && e.requestId === response.requestId);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].status, 202);
    assert.equal(requests[0].route, "POST /api/courses/:id/chat");
    assert.ok(duration(requests[0].storageMs));
  }
  const all = [...first, ...resumed];
  const jobs = all.filter(e => e.event === "job" && e.attemptKind);
  assert.ok(first.some(e => e.event === "job" && e.batchId === "plan" && e.attemptKind === "initial" && duration(e.queueMs)));
  assert.ok(resumed.some(e => e.event === "job" && e.attemptKind === "automatic"));
  for (const job of jobs) {
    assert.ok(job.requestId && !seen.has(job.requestId), "A worker reused a request or another attempt's ID");
    seen.add(job.requestId);
  }
  const dispatches = all.filter(e => e.event === "dispatch");
  assert.deepEqual(dispatches.map(e => e.costId).sort(), jobCosts.map(row => row.id).sort());
  for (const row of jobCosts) {
    const dispatch = dispatches.find(e => e.costId === row.id);
    const work = jobs.find(e => e.requestId === dispatch.requestId);
    assert.equal(work?.batchId, row.studyBatchId);
    assert.equal(work?.attemptKind, row.studyAttemptKind);
    assert.equal(dispatch.attemptKind, row.studyAttemptKind);
    const receipts = all.filter(e => e.event === "provider" && e.costId === row.id);
    // A stopped worker can lose the final receipt. Its dispatch must still be traceable.
    if (!receipts.length && row.reason === "interrupted") continue;
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].requestId, dispatch.requestId);
    assert.equal(receipts[0].attemptKind, row.studyAttemptKind);
    assert.ok(duration(receipts[0].providerMs));
    if (row.reason === "interrupted") assert.equal(receipts[0].outcome, "interrupted");
  }
}

for (const reconciled of [false, true]) test("HTTP problem sets persist through restart, restore progress and isolate accounts, courses and conversations" +
  (reconciled ? " with a matching receipt" : " with an unknown charge"), { timeout: 45000 }, async (t) => {
  const root = path.resolve(__dirname, ".."), directory = await fs.mkdtemp(path.join(os.tmpdir(), "studybridge-task-http-")), database = path.join(directory, "db.json");
  const restartMarker = path.join(directory, "provider-in-flight");
  let child, base;
  const logs = [];
  const stop = async () => { if (child?.exitCode === null) { const closed = once(child, "close"); child.kill(); await closed; } };
  t.after(async () => { await stop(); await fs.rm(directory, { recursive: true, force: true }); });
  async function start(marker = "") {
    child = spawn(process.execPath, ["--require", "./tests/fixtures/echo-ai.js", "server.js"], { cwd: root, env: {
      ...process.env, NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: database, LOCAL_DB_BACKUP_DISABLED: "true",
      TEST_STUDY_RESTART_MARKER: marker, TEST_STUDY_SETTLE_MS: "6500", SESSION_SECRET: "task-http-test-only", REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false", OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: ""
    }, stdio: ["ignore", "pipe", "pipe"] });
    const lines = [];
    logs.push(lines);
    base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Startup timed out")), 10000);
      child.once("error", reject);
      createInterface({ input: child.stdout }).on("line", line => {
        lines.push(line);
        const match = line.match(/http:\/\/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); }
      });
    });
  }
  await start(restartMarker);
  const request = async (route, method = "GET", body, cookie = "") => {
    const response = await fetch(base + route, { method, headers: { cookie, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, requestId: response.headers.get("x-request-id"), cookie: response.headers.get("set-cookie")?.split(";")[0], data: await response.json() };
  };
  const register = (email) => request("/api/auth/register", "POST", { name: "Task test", email, password: "Task-HTTP-Test-2026!", passwordConfirm: "Task-HTTP-Test-2026!" });
  const alice = await register("task-alice@example.test"), bob = await register("task-bob@example.test");
  assert.equal(alice.status, 201); assert.equal(bob.status, 201);
  const course = await request("/api/courses", "POST", { name: "Economics" }, alice.cookie), route = `/api/courses/${course.data.course.id}`;
  const other = await request("/api/courses", "POST", { name: "Other course" }, alice.cookie), otherRoute = `/api/courses/${other.data.course.id}`;
  for (let n = 0; n < 7; n++) assert.equal((await request(route + "/documents", "POST", { title: `Lecture ${n}.txt`, text: "Lecture background\n".repeat(200) + "Opportunity cost is the best alternative forgone. COURSE_EVIDENCE" }, alice.cookie)).status, 201);
  await request(otherRoute + "/documents", "POST", { title: "Other.txt", text: "opportunity cost FOREIGN_COURSE" }, alice.cookie);
  const conversation = await request(route + "/conversations", "POST", { title: "Separate chat" }, alice.cookie);
  await request(route + "/chat", "POST", { conversationId: conversation.data.conversation.id, message: "Save these notes", attachments: [{ name: "Other-chat.txt", text: "opportunity cost FOREIGN_CHAT", kind: "text" }] }, alice.cookie);
  const body = { background: true, stream: true, requestId: "http-request-0001", mode: "guided", thinkingEffort: "high", message: "请解答整套题，保留过程和出处。THINKING_HIGH", attachments: [{ name: "20-questions.txt", kind: "text", text: Array.from({ length: 20 }, (_, n) => `${n + 1}. Explain opportunity cost.\n(a) State the idea.\n(b) Calculate the result.`).join("\n") }] };
  const accepted = await request(route + "/chat", "POST", body, alice.cookie);
  assert.equal(accepted.status, 202, JSON.stringify(accepted.data));
  assert.equal(accepted.data.message.id, accepted.data.job.messageId);
  assert.equal(accepted.data.message.studyJobId, accepted.data.job.id);
  const taskRoute = route + "/study-jobs/" + accepted.data.job.id;
  assert.equal((await request(taskRoute)).status, 401);
  assert.equal((await request(taskRoute, "GET", null, bob.cookie)).status, 404);
  assert.equal((await request(otherRoute + "/study-jobs/" + accepted.data.job.id, "GET", null, alice.cookie)).status, 404);
  assert.deepEqual((await request(route + `/study-jobs?conversationId=${conversation.data.conversation.id}`, "GET", null, alice.cookie)).data.jobs, []);
  let view;
  async function until(check) {
    const deadline = Date.now() + 15000;
    do { view = (await request(taskRoute, "GET", null, alice.cookie)).data.job; if (await check(view)) return; await delay(50); } while (Date.now() < deadline);
    assert.fail(`Task state timed out: ${view?.status}, ${view?.completed}/${view?.total}`);
  }
  await until(async (job) => job.completed > 0 && job.completed < 20 &&
    await fs.access(restartMarker).then(() => true, () => false));
  const before = view.completed;
  await stop();
  // This database lives under mkdtemp. Inspect it only after the fixture has
  // stopped. The second scenario supplies a matching synthetic cost receipt.
  const costs = async () => Object.values(JSON.parse(await fs.readFile(database, "utf8")).aiCosts || {})
    .flatMap(Object.values).filter(row => row.operationId === accepted.data.job.id);
  const interrupted = (await costs()).filter(row => row.reason === "interrupted" && row.status === "unknown");
  assert.ok(interrupted.length);
  if (reconciled) {
    const db = new (require("../lib/database").StudyBridgeDatabase)();
    db.dynamo = null;
    db.local.file = database;
    for (const row of interrupted) await db.putAiCost({ ...row, status: "calculated", amountMicros: 90 });
  }
  await start();
  const restored = (await request(route + "/study-jobs", "GET", null, alice.cookie)).data.jobs[0];
  assert.equal(restored.id, accepted.data.job.id); assert.ok(restored.completed >= before);
  if (!reconciled) {
    await until(job => job.status === "partial");
    assert.match(view.error, /费用记录需要核对/);
    assert.ok(view.completed >= before && view.completed < 20);
    const paused = await costs();
    for (const old of interrupted) {
      assert.deepEqual(paused.filter(row => row.studyBatchId === old.studyBatchId), [old]);
    }
    const retry = (cookie) => request(taskRoute, "POST", { action: "retry" }, cookie);
    assert.equal((await retry(bob.cookie)).status, 404);
    const requested = await retry(alice.cookie);
    assert.equal(requested.status, 200);
    assert.equal(requested.data.job.id, accepted.data.job.id);
  }
  await until((job) => job.status === "completed");
  assert.equal(view.completed, 20); assert.equal(view.questions.length, 20);
  assert.ok(view.questions.every((question) => question.parts.length === 2 && question.status === "done"));
  assert.match(view.content, /来源：\[Lecture/); assert.match(view.content, /提取文本第/);
  assert.ok(view.timings.firstResultAt && view.timings.completedAt);
  const duplicate = await request(route + "/chat", "POST", body, alice.cookie); assert.equal(duplicate.data.job.id, view.id);
  assert.equal(duplicate.data.message.id, accepted.data.message.id);
  assert.equal((await request(route + "/chat", "POST", { ...body, thinkingEffort: "low" }, alice.cookie)).status, 409);
  // Reselecting a same-name file with different content must never return the old answer.
  const changed = { ...body.attachments[0], text:body.attachments[0].text.replace("opportunity", "different") };
  const mismatch = await request(route + "/chat", "POST", { ...body, attachments:[changed] }, alice.cookie);
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.data.job, undefined);
  const short = { ...body, retryAttachments:true, attachments:[{...body.attachments[0],text:"Just a note."}] };
  const changedType = await request(route + "/chat", "POST", short, alice.cookie);
  assert.equal(changedType.status,409);
  assert.equal(changedType.data.job,undefined);
  const restoredSet = await request(route + "/chat", "POST", { ...body, retryAttachments:true }, alice.cookie);
  assert.equal(restoredSet.status,202);
  assert.equal(restoredSet.data.job.id,view.id);
  const messages = (await request(route + "/messages", "GET", null, alice.cookie)).data.messages;
  assert.equal(messages.length, 2); assert.match(messages[1].content, /已完成 20\/20/);
  const state = JSON.parse(await fs.readFile(database, "utf8")); assert.ok(!JSON.stringify(state.materials).includes("MATH_TASK_FIXTURE"), "Task result payloads are persisted outside the resident material manifest");
  const jobCosts=Object.values(state.aiCosts || {}).flatMap(Object.values).filter(row=>row.operationId===accepted.data.job.id);
  for (const old of interrupted) {
    const original = jobCosts.find(row => row.id === old.id);
    assert.equal(original.status, reconciled ? "calculated" : "unknown");
    assert.equal(original.amountMicros, reconciled ? 90 : old.amountMicros);
    const retries = jobCosts.filter(row => row.studyBatchId === old.studyBatchId && row.studyRetry);
    assert.ok(retries.length);
    assert.ok(retries.every(row => row.studyAttemptKind === (reconciled ? "automatic" : "manual")));
  }
  assert.ok(jobCosts.some(row => row.studyRetry && row.outcome === "completed"));
  assert.ok(jobCosts.length>0, "Background study calls retain their job identity across restart");
  assert.ok(jobCosts.every(row=>row.source==='study' && row.trigger==='background' && row.userId===alice.data.user.id));
  const metered = await request(route + "/conversations", "POST", { title: "Review allowance" }, alice.cookie);
  const allowanceBefore = (await request("/api/me/ai-usage", "GET", null, alice.cookie)).data.usage;
  assert.equal(allowanceBefore.pendingUsd, 0, "Graceful shutdown releases interrupted provider reservations");
  const usageBefore = allowanceBefore.usedUsd;
  const meteredTask = await request(route + "/chat", "POST", { ...body, conversationId: metered.data.conversation.id, requestId: "metered-review-job", thinkingEffort: "auto", message: "请解答整套题，保留过程和出处", attachments: [{ ...body.attachments[0], text: body.attachments[0].text.split("\n").slice(0, 18).join("\n") }] }, alice.cookie);
  assert.equal(meteredTask.status, 202);
  let meteredView;
  for (let attempt = 0; attempt < 200; attempt++) {
    meteredView = (await request(route + "/study-jobs/" + meteredTask.data.job.id, "GET", null, alice.cookie)).data.job;
    if (meteredView.status === "completed") break;
    await delay(50);
  }
  assert.equal(meteredView.status, "completed"); assert.equal(meteredView.completed, 6);
  const usageAfter = (await request("/api/me/ai-usage", "GET", null, alice.cookie)).data.usage;
  assert.equal(Math.round((usageAfter.usedUsd - usageBefore) * 1e6), 2835, "Charge one plan, two answers and two independent reviews to the task owner");
  assert.equal(usageAfter.pendingUsd, allowanceBefore.pendingUsd, "New job releases its holds");
  assert.equal((await request("/api/me/ai-usage", "GET", null, bob.cookie)).data.usage.usedUsd, 0);
  const interactive = await request(route + "/conversations", "POST", { title: "Interactive scope" }, alice.cookie);
  for (const message of ["先给提示，等我回答再继续", "Explain question 2 only", "请问我几个问题来检查我是否真的理解了。", "这份试卷有多少道题？"]) {
    const reply = await request(route + "/chat", "POST", { ...body, conversationId: interactive.data.conversation.id, stream: false, requestId: `scope-${Math.random().toString(36).slice(2)}`, message }, alice.cookie);
    assert.equal(reply.status, 201, message);
    assert.equal(reply.data.job, undefined);
  }
  assert.deepEqual((await request(route + `/study-jobs?conversationId=${interactive.data.conversation.id}`, "GET", null, alice.cookie)).data.jobs, []);
  const grouped = await request(route + "/conversations", "POST", { title: "Retained upload group" }, alice.cookie);
  await request(route + "/chat", "POST", { message: "Save these files", conversationId: grouped.data.conversation.id, attachments: [body.attachments[0], { ...body.attachments[0], name: "second-paper.txt" }] }, alice.cookie);
  const retrySaved = requestId => request(route + "/chat", "POST", { ...body, conversationId: grouped.data.conversation.id,
    attachments: [], message: "参考 Lecture 0.txt，解答上传的整套题", requestId }, alice.cookie);
  const [continued, replay, otherId] = await Promise.all([
    retrySaved("retained-whole-group"), retrySaved("retained-whole-group"), retrySaved("retained-retry")
  ]);
  for (const response of [continued, replay, otherId]) {
    assert.equal(response.status, 202);
    assert.equal(response.data.job.id, continued.data.job.id);
    assert.equal(response.data.job.messageId, continued.data.job.messageId);
  }
  let planned;
  for (let attempt = 0; attempt < 100; attempt++) {
    planned = (await request(route + "/study-jobs/" + continued.data.job.id, "GET", null, alice.cookie)).data.job;
    if (planned.total) break;
    await delay(30);
  }
  assert.equal(planned.total, 40, "Follow-up must retain the entire last upload, not just its last file");
  await request(route + "/conversations/default", "DELETE", null, alice.cookie);
  assert.equal((await request(taskRoute, "GET", null, alice.cookie)).status, 404);
  await stop();
  checkJobTrace(logs, accepted, duplicate, jobCosts, alice.cookie);
});
