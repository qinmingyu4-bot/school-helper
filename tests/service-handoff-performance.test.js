"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { fork } = require("node:child_process");

test("handoff behind a loopback proxy abandons a busy switch and delivers one queued login across restart",
  { timeout: 30000 }, async t => {
    const root = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "handoff-http-"));
    const file = path.join(root, "data", "fixture.json");
    let port, waiting, wake;
    const children = [], forwarded = [];
    const proxy = http.createServer((req, res) => {
      const forward = () => {
        if (res.destroyed) return;
        forwarded.push([port, req.url]);
        const upstream = http.request({ hostname: "127.0.0.1", port, agent: false, path: req.url,
          method: req.method, headers: { ...req.headers, connection: "close" } }, result => {
          res.writeHead(result.statusCode, result.headers);
          result.pipe(res);
        });
        upstream.on("error", () => { res.writeHead(502); res.end(); });
        req.pipe(upstream);
      };
      if (port) return forward();
      // Only this single synthetic request may wait. No retries or replays.
      if (waiting) { res.writeHead(503); return res.end(); }
      waiting = forward;
      wake();
    });
    t.after(async () => {
      for (const { child, exit } of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await exit;
      }
      proxy.closeAllConnections();
      proxy.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    function launch(pause = false, database = file) {
      const child = fork(require.resolve("./fixtures/service-handoff-child"), [], {
        cwd: root, silent: true, execArgv: [], env: {
          PATH: process.env.PATH, NODE_ENV: "test", PORT: "0", TEST_GATE: pause ? "yes" : "no",
          LOCAL_DB_FILE: database, STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true",
          REQUIRE_EMAIL_VERIFICATION: "false", REQUIRE_INVITE_CODE: "false", SESSION_SECRET: "isolated-handoff-fixture",
          MAILBOX_SYNC_DISABLED: "true", WEB_PUSH_WORKER_DISABLED: "true"
        }
      });
      const exit = once(child, "exit");
      let stderr = "";
      child.stderr.on("data", data => { stderr += data; });
      const instance = { child, exit, refused: () => stderr.includes("Exclusive local writer unavailable"),
        async message(send) {
          const event = once(child, "message");
          if (send !== undefined) child.send(send);
          return Promise.race([event.then(([value]) => value), exit.then(() => { throw Error("Unexpected fixture exit"); })]);
        } };
      children.push(instance);
      return instance;
    }
    const first = launch(true);
    port = await first.message();
    assert.ok(Number.isInteger(port));
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const url = "http://127.0.0.1:" + proxy.address().port;
    const post = (route, body) => fetch(url + route, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const credentials = { email: "handoff@example.test", password: "Synthetic-Only-480!" };
    const saving = first.message();
    const register = post("/api/auth/register", { ...credentials, name: "Test account", passwordConfirm: credentials.password });
    register.catch(() => {});
    assert.equal(await saving, "saving");
    assert.equal(await first.message({ wait: 60 }), "expired");
    const config = await fetch(url + "/api/auth/config");
    assert.equal(config.status, 200);
    await config.arrayBuffer();
    const duplicate = launch();
    const [code, signal] = await duplicate.exit;
    assert.equal(code, 1);
    assert.equal(signal, null);
    assert.equal(duplicate.refused(), true);
    first.child.send("resume");
    const registered = await register;
    assert.equal(registered.status, 201);
    const cookie = registered.headers.get("set-cookie").split(";")[0];
    const id = (await registered.json()).user.id;
    const events = await fetch(url + "/api/classmates/events", { headers: { cookie } });
    assert.equal(events.status, 200);
    const stream = events.text();
    stream.catch(() => {});
    const parked = new Promise(resolve => { wake = resolve; });
    const started = performance.now();
    port = null;
    const login = post("/api/auth/login", credentials);
    login.catch(() => {});
    await parked;
    assert.equal(await first.message({ wait: 5000 }), "closing");
    assert.deepEqual(await first.exit, [0, null]);
    assert.match(await stream, /retry: 2000/);
    assert.equal(Object.keys(JSON.parse(await fs.readFile(file)).sessions).length, 1);
    const next = launch();
    port = await next.message();
    assert.ok(Number.isInteger(port));
    waiting();
    const result = await login;
    assert.equal(result.status, 200);
    assert.equal((await result.json()).user.id, id);
    t.diagnostic("Isolated proxy wait including restart and password verification (ms) " + Math.round(performance.now() - started));
    const me = await fetch(url + "/api/me", { headers: { cookie } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.id, id);
    assert.equal(forwarded.filter(([, route]) => route === "/api/auth/register").length, 1);
    assert.deepEqual(forwarded.filter(([, route]) => route === "/api/auth/login"), [[port, "/api/auth/login"]]);
    assert.equal(await next.message({ wait: 5000 }), "closing");
    assert.deepEqual(await next.exit, [0, null]);
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    assert.equal(Object.keys(saved.users).length, 1);
    assert.equal(Object.keys(saved.sessions).length, 2);

    const checkout = path.join(root, "checkout"), backup = path.join(root, "backup");
    await fs.mkdir(checkout);
    await require("../scripts/release-backup").backupRelease({
      root: checkout, directory: backup, env: { LOCAL_DB_FILE: file },
      previousCommit: "a".repeat(40), targetCommit: "b".repeat(40)
    });
    const restored = path.join(root, "restored"), snapshot = path.join(backup, "database.json");
    const bytes = await fs.readFile(snapshot);
    await fs.cp(backup, restored, { recursive: true, errorOnExist: true, force: false });
    const recovery = launch(false, path.join(restored, "database.json"));
    port = await recovery.message();
    const restoredMe = await fetch(url + "/api/me", { headers: { cookie } });
    assert.equal(restoredMe.status, 200);
    assert.equal((await restoredMe.json()).user.id, id);
    assert.equal(await recovery.message({ wait: 5000 }), "closing");
    assert.deepEqual(await recovery.exit, [0, null]);
    assert.ok((await fs.readFile(snapshot)).equals(bytes));
    assert.ok(JSON.stringify(JSON.parse(await fs.readFile(file))) === JSON.stringify(saved));
  });
