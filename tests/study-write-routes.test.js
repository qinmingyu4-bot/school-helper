"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { readEvents } = require("../public/chat-stream");

test("HTTP study writes stay scoped when replies and submission receipts arrive late", { timeout: 35000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-writes-"));
  const marker = path.join(dir, "answer-in-flight"), file = path.join(dir, "db.json");
  const child = spawn(process.execPath, ["--require", "./tests/fixtures/echo-ai.js", "server.js"], {
    cwd: path.resolve(__dirname, ".."), stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: file,
      LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: "study-write-routes-test-only",
      REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "",
      OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false", TEST_STUDY_RESTART_MARKER: marker }
  });
  t.after(async () => {
    if (child.exitCode === null) { const done = once(child, "exit"); child.kill(); await done; }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(Error("Server startup timed out")), 10000);
    child.once("error", reject);
    child.once("exit", code => { clearTimeout(timer); reject(Error("Server exited " + code)); });
    child.stdout.on("data", chunk => {
      output += chunk;
      const port = output.match(/http:\/\/localhost:(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve("http://127.0.0.1:" + port); }
    });
  });
  const send = (route, method, body, cookie) => fetch(base + route, {
    method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body)
  });
  async function register(email) {
    const password = "Test-Write-Scopes-2026!";
    const res = await send("/api/auth/register", "POST", { email, name: "Study test", password, passwordConfirm: password }, "");
    assert.equal(res.status, 201);
    await res.json();
    return res.headers.get("set-cookie").split(";")[0];
  }
  const owner = await register("owner@example.test"), other = await register("other@example.test");
  async function api(route, method = "GET", body, status = 200, cookie = owner) {
    const res = await send(route, method, body, cookie);
    assert.equal(res.status, status, method + " " + route);
    return res.json();
  }
  const makeCourse = async name => "/api/courses/" + (await api("/api/courses", "POST", { name }, 201)).course.id;
  const course = await makeCourse("Economics"), sibling = await makeCourse("Physics");
  const thread = async title => (await api(course + "/conversations", "POST", { title }, 201)).conversation.id;

  await t.test("cancel is owner-only and replaying a second submission ID cannot restart a stopped task", async () => {
    const conversationId = await thread("Exercises"), query = "?conversationId=" + conversationId;
    const text = Array.from({ length: 8 }, (_, n) => `${n + 1}. Explain opportunity cost.`).join("\n");
    const body = { conversationId, background: true, stream: true, message: "请解答整套题", requestId: "original-submit",
      attachments: [{ name: "worksheet.txt", kind: "text", text }] };
    const later = { ...body, requestId: "resubmitted-after-timeout" };
    const submit = data => api(course + "/chat", "POST", data, 202);
    const { job, message } = await submit(body);
    const task = "/study-jobs/" + job.id, cancel = { action: "cancel" };
    assert.equal(job.messageId, message.id);
    const deadline = Date.now() + 12000;
    while (!await fs.access(marker).then(() => true, () => false)) {
      assert.ok(Date.now() < deadline, "Fixture never entered a running answer batch");
      await delay(20);
    }
    await api(course + task, "POST", cancel, 401, "");
    await api(course + task, "POST", cancel, 404, other);
    await api(sibling + task, "POST", cancel, 404);
    await api(course + task, "POST", { action: "unknown" }, 400);
    const duplicate = await submit(later);
    assert.equal(duplicate.job.id, job.id);
    assert.equal(duplicate.job.status, "running");
    const stopped = (await api(course + task, "POST", cancel)).job;
    assert.equal(stopped.status, "canceled");
    await api(course + task, "POST", { action: "retry" }, 404, other);
    assert.deepEqual((await api(course + task, "POST", cancel)).job, stopped);
    const replay = await submit(later);
    assert.deepEqual(replay.job, stopped);
    assert.equal(replay.message.id, message.id);
    assert.deepEqual((await api(course + "/study-jobs" + query)).jobs, [stopped]);
    assert.deepEqual((await api(course + "/messages" + query)).messages.map(m => m.id), [message.id]);
    assert.deepEqual((await api(course + "/file-library" + query)).files.map(f => f.name), ["worksheet.txt"]);
    assert.deepEqual((await api(course + "/file-library")).files, []);
    const retry = (await api(course + task, "POST", { action: "retry" })).job;
    assert.equal(retry.id, job.id);
    assert.equal(retry.status, "running");
    // The old tab's cancellation arrives after the retry reached the server.
    await api(course + task, "POST", { ...cancel, retryGeneration: 0 }, 409);
    await api(course + task, "POST", { ...cancel, retryGeneration: "1" }, 400);
    const current = (await api(course + task)).job;
    assert.equal(job.retryGeneration, 0);
    assert.equal(retry.retryGeneration, 1);
    assert.equal(current.status, "running");
    assert.equal((await api(course + task, "POST", { ...cancel, retryGeneration: 1 })).job.status, "canceled");
    await api(course + task, "POST", { action: "retry", retryGeneration: 0 }, 409);
    assert.equal((await api(course + task)).job.status, "canceled");
    await api(course + "/conversations/" + conversationId, "DELETE");
    await api(course + task, "POST", { action: "retry" }, 404);
    await api(course + "/chat", "POST", later, 404);
  });

  await t.test("deleting a conversation after the first stream delta blocks late replies", async () => {
    const conversationId = await thread("Delete during reply");
    const stream = await send(course + "/chat", "POST", { conversationId, stream: true, message: "STREAM_SLOW" }, owner);
    assert.equal(stream.status, 200);
    let removed = false;
    await readEvents(stream, async ({ event }) => {
      if (event !== "delta" || removed) return;
      removed = true;
      await api(course + "/conversations/" + conversationId, "DELETE");
    });
    assert.ok(removed);
    await api(course + "/messages?conversationId=" + conversationId, "GET", undefined, 404);
    assert.deepEqual((await api(course + "/messages")).messages, []);
    const db = JSON.parse(await fs.readFile(file, "utf8"));
    assert.ok(!Object.values(db.messages).some(m => m.conversationId === conversationId));
  });
});
