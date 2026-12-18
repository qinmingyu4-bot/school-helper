"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");

test("one trace per HTTP request across login, streaming reply, schedule import and note creation", { timeout: 30000 }, async t => {
  const root = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "sb-window-"));
  const child = fork(require.resolve("./fixtures/observation-http.cjs"), [], {
    cwd: root, execArgv: [], silent: true, env: {
      PATH: process.env.PATH, NODE_ENV: "test", PORT: "0", LOCAL_DB_FILE: path.join(root, "fixture.json"),
      STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true", REQUIRE_INVITE_CODE: "false",
      REQUIRE_EMAIL_VERIFICATION: "false", SESSION_SECRET: "fixture-only-observation", WEB_PUSH_WORKER_DISABLED: "true",
      MAILBOX_SYNC_DISABLED: "true", OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false"
    }
  });
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exit;
    await fs.rm(root, { recursive: true, force: true });
  });
  function command(message) {
    const value = once(child, "message").then(([data]) => data);
    if (message) child.send(message);
    return Promise.race([value, exit.then(() => { throw Error("Premature fixture exit"); })]);
  }
  const base = "http://127.0.0.1:" + await command();
  const post = async (url, body, cookie = "") => {
    const response = await fetch(base + url, { method: "POST", body: JSON.stringify(body),
      headers: { cookie, "content-type": "application/json" } });
    assert.ok(response.ok, "Unexpected status " + response.status);
    return response;
  };
  const credentials = { email: "not-in-counters@example.test", password: "Observation-Only-943!" };
  const created = await post("/api/auth/register", { ...credentials, name: "Test", passwordConfirm: credentials.password });
  await created.arrayBuffer();
  assert.equal(await command("start"), true);
  const login = await post("/api/auth/login", credentials);
  await login.arrayBuffer();
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const id = (await (await post("/api/courses", { name: "Math" }, cookie)).json()).course.id;
  const course = "/api/courses/" + id;
  const reply = await post(course + "/chat", { stream: true, message: "SYNTHETIC_PROMPT_MARKER", mode: "guided" }, cookie);
  const stream = await reply.text();
  assert.ok(stream.includes("event: delta") && stream.includes("event: done") && !stream.includes("event: error"));
  const imported = await post("/api/schedule/import", { timeZone: "UTC",
    items: [{ kind: "DDL", title: "SYNTHETIC_TASK_MARKER", startsAt: "2030-05-08T15:00" }] }, cookie);
  assert.equal((await imported.json()).saved, 1);
  const note = await post(course + "/notes", { title: "SYNTHETIC_NOTE_MARKER" }, cookie);
  assert.ok((await note.json()).document.id);
  const snapshot = await command("snapshot");
  const serialized = JSON.stringify(snapshot);
  assert.ok(!serialized.includes(id) && !serialized.includes(cookie));
  assert.doesNotMatch(serialized, /not-in-counters|SYNTHETIC_|SECRET|@example/);
  for (const [family, stages] of Object.entries({
    login: ["auth", "session", "activity", "queue", "save"],
    chat: ["firstDelta", "provider", "queue", "save"], schedule: ["queue", "save"], note: ["queue", "save"]
  })) {
    const rows = snapshot.windows.map(slot => slot.business[family]).filter(Boolean);
    assert.equal(rows.reduce((n, row) => n + row.total, 0), 1, family);
    for (const name of ["total", ...stages]) {
      assert.equal(rows.reduce((n, row) => n + (row.metrics[name]?.n || 0), 0), 1, family + "." + name);
    }
  }
  assert.equal(await command("stop"), false);
  const me = await fetch(base + "/api/me", { headers: { cookie } });
  assert.equal(me.status, 200);
  await me.arrayBuffer();
  child.kill("SIGINT");
  assert.deepEqual(await exit, [0, null]);
});
