"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { SOL_MODEL } = require("../lib/ai-models");
const { readEvents } = require("../public/chat-stream");

// Reuse the existing provider fixture. Pause only Alice's second reading so
// Bob must be able to finish before the first request can settle.
if (process.argv[2] === "--upload-server") {
  require("./fixtures/echo-ai");
  const echo = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (process.argv[3] === "interrupt" && String(url).endsWith("/chat/completions")) {
      const { messages } = JSON.parse(options.body);
      if (messages[0].content.startsWith("StudyBridge source reading/") && messages[1].content.includes("ALICE_END")) {
        process.send("second-section");
        await once(process, "message");
        return Response.json({ choices: [{ finish_reason: "length", message: { content: "partial" } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 } });
      }
    }
    return echo(url, options);
  };
  require("../server");
} else {
  require("node:test")("29/30: concurrent uploads isolate section failures and retain the original text after restart",
    { timeout: 30000 }, continuity);
}

async function continuity(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "study-upload-resume-"));
  let child, base;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, "exit");
    child.kill();
    await exit;
  }
  t.after(async () => { await stop(); await fs.rm(dir, { recursive: true, force: true }); });
  async function start(phase) {
    child = fork(__filename, ["--upload-server", phase], {
      cwd: path.resolve(__dirname, ".."), silent: true, env: {
        ...process.env, NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: path.join(dir, "db.json"),
        LOCAL_DB_BACKUP_DISABLED: "true", SESSION_SECRET: "upload-continuity-test", REQUIRE_INVITE_CODE: "false",
        REQUIRE_EMAIL_VERIFICATION: "false", OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false",
        OPENAI_COMPLEX_MODEL: SOL_MODEL, OPENAI_SIMPLE_MODEL: "gpt-6-luna", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: ""
      }
    });
    child.stderr.resume();
    base = await new Promise((resolve, reject) => {
      let output = "";
      child.once("error", reject);
      child.once("exit", () => reject(Error("Upload server exited")));
      child.stdout.on("data", chunk => {
        if (output === null) return;
        output += chunk;
        const port = output.match(/http:\/\/localhost:(\d+)/)?.[1];
        if (port) { output = null; resolve("http://127.0.0.1:" + port); }
      });
    });
  }
  async function post(route, body, cookie = "") {
    return fetch(base + route, { method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body), signal: t.signal });
  }
  async function register(name) {
    const password = "Test-Upload-Continuity-2026!";
    const response = await post("/api/auth/register", { name, email: name + "@example.test", password, passwordConfirm: password });
    assert.equal(response.status, 201);
    await response.json();
    const text = name + "_START\n" + "lecture 讲义\n".repeat(8500) + name + "_MIDDLE\n" +
      "中文 exercise\n".repeat(8500) + name + "_END";
    const file = { fileName: "same.txt", fileData: "data:text/plain;base64," + Buffer.from(text).toString("base64") };
    return { text, file, cookie: response.headers.get("set-cookie").split(";")[0] };
  }
  const chat = (user, extra) => post("/api/courses/general/chat", {
    message: "Continue to solve the problem in the uploaded file", thinkingEffort: "high", ...extra
  }, user.cookie);
  async function check(user, response, other) {
    assert.equal(response.status, 201);
    const { messages, model } = await response.json();
    const raw = messages[1].content;
    assert.ok(!raw.includes(other), "another user's material reached the provider");
    assert.equal(model, SOL_MODEL);
    const answer = JSON.parse(raw.slice(raw.indexOf("{")));
    assert.equal(answer.model, SOL_MODEL);
    assert.equal(answer.reasoning_effort, "high");
    // Only inspect the current material block. An echoed copy from history
    // must never be enough to pass this assertion.
    const material = answer.messages.at(-1).content.split("Course materials and saved chat attachments for the current course:\n")[1]
      .split("\n\nRecent chat in the current course:")[0];
    const reads = material.split("\n").filter(line => line.startsWith('{"ranges":'));
    assert.equal(reads.length, 2);
    const pieces = reads.map(line => {
      const request = JSON.parse(JSON.parse(line).notes);
      assert.equal(request.model, model);
      assert.equal(request.store, false);
      return JSON.parse(request.messages[1].content).source.split("\n").slice(2).join("\n");
    });
    assert.ok(pieces.join("") === user.text, "section requests must exactly reconstruct the private upload");
  }

  await start("interrupt");
  const alice = await register("ALICE"), bob = await register("BOB");
  const paused = once(child, "message", { signal: t.signal });
  const pending = await chat(alice, { attachments: [alice.file], stream: true });
  assert.equal(pending.status, 200);
  assert.equal((await paused)[0], "second-section");
  await check(bob, await chat(bob, { attachments: [bob.file] }), "ALICE_");
  child.send("release");
  const events = [];
  await readEvents(pending, ({ event, data }) => {
    events.push(event);
    if (event === "error") assert.deepEqual(JSON.parse(data).messages.map(row => row.role), ["user"]);
  });
  assert.ok(events.includes("error") && !events.includes("done") && !events.includes("delta"));
  await stop();
  await start("resume");
  for (const [student, roles] of [[alice, ["user"]], [bob, ["user", "assistant"]]]) {
    const history = await fetch(base + "/api/courses/general/messages", { headers: { cookie: student.cookie }, signal: t.signal });
    assert.equal(history.status, 200);
    const { messages } = await history.json();
    assert.deepEqual(messages.map(row => row.role), roles);
    assert.equal(messages[0].attachments.length, 1);
  }
  await Promise.all([
    chat(alice).then(response => check(alice, response, "BOB_")),
    chat(bob).then(response => check(bob, response, "ALICE_"))
  ]);
}
