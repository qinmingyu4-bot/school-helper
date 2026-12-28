"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServiceDrain } = require("../lib/service-drain");

function gate() {
  let open;
  const ready = new Promise(resolve => { open = resolve; });
  return { open, ready };
}
const turn = () => new Promise(resolve => setImmediate(resolve));

test("shutdown rejects new work but waits for accepted handlers, providers and chained local writes", async () => {
  const drain = createServiceDrain();
  const events = [], http = gate(), provider = gate(), disk = gate();
  const store = { pending: Promise.resolve() };
  const server = { close(done) { events.push("close"); done(); } };
  const accepted = drain.request({}, async () => {
    events.push("response");
    await http.ready;
    events.push("usage");
  });
  drain.track(provider.ready.then(() => {
    events.push("settled");
    store.pending = disk.ready.then(() => {
      events.push("saved");
      store.pending = turn().then(() => events.push("saved-again"));
    });
  }));
  const options = { server, store, closeStreams() { events.push("notifications"); },
    workers: [() => { events.push("worker"); provider.open(); }] };
  const finished = drain.stop(options);
  assert.equal(drain.stop(options), finished);
  const refused = { writeHead(code) { this.code = code; }, end() {} };
  drain.request(refused, () => assert.fail("started during shutdown"));
  assert.equal(refused.code, 503);
  await turn();
  assert.deepEqual(events, ["response", "close", "notifications"]);
  http.open();
  await accepted;
  await turn();
  assert.deepEqual(events.slice(-3), ["usage", "worker", "settled"]);
  disk.open();
  await finished;
  assert.deepEqual(events.slice(-2), ["saved", "saved-again"]);
  assert.equal(drain.busy, false);
});

test("worker failure does not bypass the other workers or the final deferred operation", async () => {
  const drain = createServiceDrain();
  const calls = [];
  const result = drain.stop({
    server: { close(done) { done(); } }, closeStreams() {},
    workers: [() => { throw Error("test"); }, () => { drain.later(() => calls.push("deferred")); }]
  });
  await assert.rejects(result, /shutdown incomplete/);
  assert.deepEqual(calls, ["deferred"]);
  assert.equal(drain.busy, false);
});

test("HTTP handler survives two shutdown signals during a real delayed write", { timeout: 15000 }, async t => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { once } = require("node:events");
  const root = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "drain-http-"));
  const database = path.join(root, "fixture.json");
  const serverFile = path.resolve(__dirname, "../server.js");
  const storeFile = require.resolve("../lib/local-store");
  const child = require("node:child_process").fork("-e", [
    "const { LocalStore } = require(" + JSON.stringify(storeFile) + ");" +
    "const write = LocalStore.prototype.save; let first = true;" +
    "LocalStore.prototype.save = async function (state) {" +
    "if (first && Object.keys(state.users || {}).length) { first = false;" +
    "process.send('writing'); await new Promise(r => process.once('message', r)); }" +
    "return write.call(this, state); };" +
    "console.log = msg => { const m = String(msg).match(/localhost:(\\d+)/); if(m) process.send(Number(m[1])); };" +
    "require(" + JSON.stringify(serverFile) + ");" +
    "for(const name of ['SIGTERM','SIGINT']) process.on(name, () => process.send(name));"
  ], { execArgv: [], silent: true, env: { NODE_ENV: "test", PORT: "0", STUDYBRIDGE_DB: "local",
    LOCAL_DB_FILE: database, LOCAL_DB_BACKUP_DISABLED: "true", REQUIRE_INVITE_CODE: "false",
    REQUIRE_EMAIL_VERIFICATION: "false", MAILBOX_SYNC_DISABLED: "true", WEB_PUSH_WORKER_DISABLED: "true" } });
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    await fs.rm(root, { recursive: true, force: true });
  });
  const [port] = await once(child, "message");
  assert.ok(Number.isInteger(port));
  const busy = once(child, "message");
  const password = "Test-Synthetic-Only-123!";
  const response = fetch("http://127.0.0.1:" + port + "/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "drain@example.test", name: "Test", password, passwordConfirm: password })
  });
  response.catch(() => {});
  assert.equal((await busy)[0], "writing");
  const config = await fetch("http://127.0.0.1:" + port + "/api/auth/config");
  assert.equal(config.status, 200);
  assert.equal((await config.json()).emailVerificationRequired, false);
  for (const sig of ["SIGINT", "SIGINT", "SIGTERM"]) {
    const acknowledged = once(child, "message");
    child.kill(sig);
    assert.equal((await acknowledged)[0], sig);
  }
  child.send("release");
  const answer = await response;
  assert.ok(answer.ok, "accepted request must complete");
  await answer.arrayBuffer();
  const [code, signal] = await exited;
  assert.equal(code, 0);
  assert.equal(signal, null);
  const state = JSON.parse(await fs.readFile(database, "utf8"));
  assert.equal(Object.keys(state.users).length, 1);
  assert.equal(Object.keys(state.sessions).length, 1);
});

test("a stalled request cannot hold shutdown indefinitely or claim success", async () => {
  const drain = createServiceDrain(), work = gate();
  drain.request({}, () => work.ready);
  let forced = 0, stopped = 0;
  const server = { close(done) { done(); }, closeAllConnections() { forced++; } };
  await assert.rejects(drain.stop({ server, closeStreams() {}, workers: [() => { stopped++; }],
    graceMs: 20, cleanupMs: 40 }), /shutdown incomplete/);
  assert.equal(forced, 1);
  assert.equal(stopped, 1);
  work.open();
  await drain.flush();
});

test("a disconnected client cannot end the application's outstanding write", async () => {
  const drain = createServiceDrain(), disk = gate(), events = [];
  const res = { destroyed: false };
  drain.request(res, async () => { await disk.ready; events.push("persisted"); });
  res.destroyed = true;
  const stopped = drain.stop({ server: { close(done) { done(); } }, closeStreams() {},
    workers: [() => events.push("stop")] });
  await turn();
  assert.deepEqual(events, []);
  disk.open();
  await stopped;
  assert.deepEqual(events, ["persisted", "stop"]);
});

test("a failed final save prevents a clean drain even when the handler catches it", async t => {
  const fs = require("node:fs/promises");
  const { LocalStore } = require("../lib/local-store");
  const dir = await fs.mkdtemp(require("node:path").join(require("node:os").tmpdir(), "drain-save-"));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const store = new LocalStore(dir + "/db.json");
  const drain = createServiceDrain(), http = gate();
  store.save = async () => { throw Error("disk full"); };
  drain.request({}, async () => {
    await http.ready;
    await store.write(s => { s.users.a = {}; }).catch(() => {});
  });
  const result = drain.stop({store, server:{close(done){done();}}, closeStreams(){}, workers:[]});
  http.open();
  await assert.rejects(result, /shutdown incomplete/);
  assert.equal((await store.load()).users.a, undefined);
});

test("a failed HTTP close cannot certify a stopped writer", async () => {
  const drain = createServiceDrain();
  const server = {close(done){done(Error("close failed"));}};
  await assert.rejects(drain.stop({server, closeStreams(){}, workers:[]}), /shutdown incomplete/);
});
