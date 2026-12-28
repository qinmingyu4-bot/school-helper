"use strict";
// Run only in two disposable sibling source archives, never in a live checkout.
// Uses real local processes, a synthetic database and the in-memory provider.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { setTimeout: sleep } = require("node:timers/promises");
const { root, recoveryRoot } = require("../helpers/rollback-root");
const { backupRelease } = require("../../scripts/release-backup");
const { verifyBootstrap } = require("../../scripts/verify-study-bootstrap");
const { restore } = require("../../lib/local-backup");
const { transition, stopWriter } = require("../../scripts/study-transition");
const { directory, paused } = require("../../lib/study-transition");
const stamp = () => performance.now();
const elapsed = start => Math.round(stamp() - start);
async function run() {
  const prior = await recoveryRoot();
  assert.notEqual(prior, root);
  const [previous, target] = process.argv.slice(2);
  for (const sha of [previous, target]) assert.match(sha, /^[0-9a-f]{40}$/);
  assert.notEqual(previous, target);
  for (const folder of [prior, root]) {
    assert.equal(paused(folder), false);
    for (const name of [".git", ".data", ".env", ".env.beta"]) {
      await assert.rejects(fs.lstat(path.join(folder, name)), { code: "ENOENT" });
    }
  }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb30-data-"));
  const dbFile = path.join(tmp, "live", "studybridge.json");
  const env = { NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local", LOCAL_DB_FILE: dbFile,
    LOCAL_DB_BACKUP_DISABLED: "true", MAILBOX_SYNC_DISABLED: "true", WEB_PUSH_WORKER_DISABLED: "true",
    OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false", SESSION_SECRET: "handover-local-only",
    REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false", TEST_STUDY_DELAY: "400" };
  const serialRecovery = process.env.SB_TEST_SERIAL_RECOVERY === "1";
  if (serialRecovery) console.log("Recovery runs serial with the grouping module blocked.");
  const preload = path.join(tmp, "loopback.cjs");
  await fs.writeFile(preload, `
    const http = require("node:http");
    const listen = http.Server.prototype.listen;
    http.Server.prototype.listen = function(port, host, done) { return listen.call(this, 0, "127.0.0.1", done); };
    if (process.env.LOCAL_DB_WRITE_MODE === "serial") {
      const loader = require("node:module"), originalLoad = loader._load;
      loader._load = function(name, ...rest) {
        if (name === "./local-write-group") throw Error("simulated broken grouping module");
        return originalLoad.call(this, name, ...rest);
      };
    }
    if (process.env.SB_TEST_FAIL === "1") {
      const health = require(process.cwd() + "/lib/service-health");
      const original = health.createServiceHealth;
      health.createServiceHealth = opts => original({ ...opts, probe: async () => { throw Error("test outage"); } });
    }
  `, { flag: "wx" });
  let proc, closed, origin, cookie, current, route, request, jobURL, id;
  const read = async () => JSON.parse(await fs.readFile(dbFile, "utf8"));
  async function api(url, body) {
    const res = await fetch(origin + url, { method: body ? "POST" : "GET", redirect: "error",
      headers: { cookie: cookie || "", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(8000) });
    if (url === "/api/auth/register") cookie = res.headers.get("set-cookie")?.split(";")[0];
    return { status: res.status, data: await res.json() };
  }
  async function start(folder, fail = false) {
    assert.equal(proc, undefined, "never overlap writers");
    current = folder;
    proc = spawn(process.execPath, ["--require", preload, "--require", "./tests/fixtures/echo-ai.js", "server.js"],
      { cwd: folder, env: { ...env,
        LOCAL_DB_WRITE_MODE: serialRecovery && folder === prior ? "serial" : "grouped",
        SB_TEST_FAIL: fail ? "1" : "0" }, stdio: ["ignore", "pipe", "ignore"] });
    closed = once(proc, "close");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("server start timeout")), 15000);
      proc.once("exit", () => { clearTimeout(timer); reject(Error("server closed before startup")); });
      createInterface({ input: proc.stdout }).on("line", line => {
        const match = line.match(/localhost:(\d+)/);
        if (match) { clearTimeout(timer); origin = "http://127.0.0.1:" + match[1]; resolve(); }
      });
    });
    const health = await api("/api/health");
    assert.equal(health.status, fail ? 503 : 200, "health");
    assert.equal(health.data.ok, !fail);
    assert.equal(health.data.db, "local");
  }
  async function stop() {
    proc.kill("SIGTERM");
    const [code, signal] = await closed;
    proc = undefined;
    assert.equal(signal, null);
    assert.equal(code, 0, "old writer must drain before activation");
  }
  async function stopHeld(tag, candidate = false) {
    let exited = false;
    await stopWriter(current, tag, candidate, {
      getPid() { return proc.pid; },
      async stop() { await stop(); exited = true; },
      inspect() {
        assert.ok(exited && !proc);
        return {pid:0, pm2_env:{status:"stopped",exit_code:0}};
      }
    });
  }
  async function transfer(folder) {
    assert.equal(proc, undefined);
    assert.equal(paused(current), true);
    assert.equal(paused(folder), false);
    await fs.rename(directory(current), directory(folder));
  }
  function handshake(action, tag) {
    return transition(action, current, tag, { poll: 20, timeout: 30000, processId() {
      assert.equal(proc.exitCode, null);
      return proc.pid;
    } });
  }
  async function history() {
    const messages = await api(route + "/messages");
    assert.equal(messages.status, 200);
    assert.equal(messages.data.messages.length, 2);
    assert.match(messages.data.messages[1].content, /已完成 20\/20/);
    assert.equal((await api(jobURL)).data.job.completed, 20);
  }
  async function cycle(name, dest, fail) {
    const source = current, from = current === prior ? previous : target;
    const to = dest === root ? target : previous;
    const times = {};
    const begin = stamp();
    const hold = handshake("hold", to);
    hold.catch(() => {});
    while (!paused(current)) {
      assert.ok(elapsed(begin) < 10000, "hold not acquired");
      await sleep(10);
    }
    const blocked = await api(route + "/chat", { ...request, requestId: "paused-" + name });
    assert.equal(blocked.status, 503, "new work refused during hold");
    const query = await api(jobURL);
    assert.equal(query.status, 200, "old progress still readable");
    if (name === "forward") assert.ok(query.data.job.completed < 20);
    await hold;
    times.drain = elapsed(begin);
    await history();
    const before = await read();
    assert.equal(Object.keys(before.studyJobs).length, 1);
    const rows = state => Object.values(state.aiCosts || {}).flatMap(Object.values).filter(r => r.operationId === id);
    const receipts = rows(before);
    assert.ok(receipts.length > 0 && receipts.every(r => r.status !== "pending"));
    const downtime = stamp();
    await stopHeld(to);
    times.exit = elapsed(downtime);
    const archive = path.join(tmp, "backup-" + name), restored = path.join(tmp, "restore-" + name);
    const tick = stamp();
    await backupRelease({ root: source, directory: archive, env: { ...env, PORT: "3000" },
      previousCommit: from, targetCommit: to });
    times.backup = elapsed(tick);
    const verify = stamp();
    const counts = await restore(archive, restored);
    assert.ok(counts.materials > 0);
    const copy = JSON.parse(await fs.readFile(path.join(restored, "database.json"), "utf8"));
    assert.deepEqual(copy, await read(), "isolated copy matches stopped writer");
    await verifyBootstrap(dbFile, archive, from, to);
    times.restoreCheck = elapsed(verify);
    const boot = stamp();
    await transfer(dest);
    await start(dest, fail);
    times.bootProbe = elapsed(boot);
    assert.equal(paused(dest), true);
    if (fail) {
      const back = stamp();
      await stopHeld(to, true);
      await transfer(source);
      await start(source);
      times.fallback = elapsed(back);
    }
    const reopen = stamp();
    await handshake("resume", to);
    assert.equal(paused(current), false);
    times.resume = elapsed(reopen);
    await history();
    const same = await api(route + "/chat", request);
    assert.equal(same.status, 202);
    assert.equal(same.data.job.id, id);
    times.usable = elapsed(downtime);
    const after = await read();
    assert.deepEqual(rows(after), receipts, "no new charges on replay");
    assert.equal(Object.keys(after.studyJobs).length, 1);
    assert.ok(after.documents[documentId], "preserve changes since earlier snapshots");
    assert.equal((await api("/api/courses")).status, 200);
    console.log("SB30", JSON.stringify({ name, times, materials: counts.materials, receipts: receipts.length,
      unknown: receipts.filter(row => row.status === "unknown").length, completed: 20 }));
  }
  let documentId;
  async function addDocument(name) {
    const doc = await api(route + "/documents", { title: name + ".txt", text: "Opportunity cost is the best alternative forgone. " + name });
    assert.equal(doc.status, 201);
    documentId = doc.data.document.id;
  }
  try {
    await start(prior);
    const password = "Local-Only-Synthetic-30!";
    assert.equal((await api("/api/auth/register", { name: "Trial", email: "trial@example.test",
      password, passwordConfirm: password })).status, 201);
    const course = await api("/api/courses", { name: "Example" });
    assert.equal(course.status, 201);
    route = "/api/courses/" + course.data.course.id;
    await addDocument("initial");
    request = { background: true, stream: true, requestId: "replay-30-synthetic", mode: "guided",
      message: "请解答整套题，保留过程和出处。", attachments: [{ name: "20-questions.txt", kind: "text",
        text: Array.from({ length: 20 }, (_, i) => (i + 1) + ". Explain opportunity cost.\n(a) State the idea.\n(b) Calculate the result.").join("\n") }] };
    const accepted = await api(route + "/chat", request);
    assert.equal(accepted.status, 202);
    id = accepted.data.job.id;
    jobURL = route + "/study-jobs/" + id;
    await cycle("forward", root, false);
    await addDocument("after-forward");
    await cycle("rollback", prior, false);
    await addDocument("after-rollback");
    await cycle("failed-probe", root, true);
    await stop();
    await assert.rejects(verifyBootstrap(dbFile, path.join(tmp, "backup-forward"), previous, target), /Database changed/);
    assert.ok((await read()).documents[documentId]);
  } finally {
    if (proc) { proc.kill("SIGKILL"); await closed; }
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error.message, error.stack?.split("\n").filter(s => s.includes("study-handover")).slice(-2)); process.exitCode = 1; });
