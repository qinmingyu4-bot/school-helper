"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync } = require("node:child_process");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  test("status service needs Node 22.13 or newer", { skip: true }, () => {});
  return;
}
const { openStore, services, probe, collect, INTERVAL, DAY } = require("../status/monitor");
const { history } = require("../status/history");
const { createServer } = require("../status/server");
const t0 = Date.UTC(2026, 1, 26, 15, 58, 0);
function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "studybridge-status-"));
  const db = openStore(folder);
  t.after(() => {
    db.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  function write(t, changes = {}) {
    const sample = Object.fromEntries(services.map((key) => [key, { state: "ok" }]));
    db.prepare("INSERT INTO samples VALUES (?,?)").run(t, JSON.stringify({ ...sample, ...changes }));
  }
  return { db, write, folder };
}

test("monitor reads only three production URLs, distinguishes slow from failed and limits public fields", async (t) => {
  const { db } = fixture(t);
  const urls = [];
  const result = await collect(
    db,
    async (url, opts) => {
      assert.equal(opts.redirect, "manual");
      assert.ok(opts.signal);
      urls.push(url);
      if (url.endsWith("login")) throw Error("private socket reason");
      if (url.endsWith("health"))
        return Response.json(
          {
            ok: false,
            db: "secret",
            database: { ok: true },
            workers: {
              study: { enabled: true, ok: false, status: "failed" },
              mailbox: { enabled: false, ok: true },
            },
          },
          { status: 503 },
        );
      return new Response("<title>StudyBridge</title>");
    },
    () => t0,
  );
  assert.deepEqual(urls.sort(), [
    "https://studybridge.ink/",
    "https://studybridge.ink/api/health",
    "https://studybridge.ink/login",
  ]);
  assert.equal(result.study.state, "down");
  assert.equal(result.mailbox.state, "unknown");
  assert.equal(result.api.state, "ok");
  assert.equal(result.home.state, "ok");
  assert.equal(result.login.state, "down");
  assert.doesNotMatch(JSON.stringify(history(db)("live", t0)), /private|secret|socket/);
  let time = 0;
  assert.deepEqual(
    await probe(
      "home",
      async () => new Response("<title>StudyBridge</title>"),
      () => (time += 2400),
    ),
    { home: { state: "slow", ms: 2400 } },
  );
  assert.equal((await probe("home", async () => new Response("maintenance"))).home.state, "down");
});

test("interruption, partial coverage, recovery and gaps stay distinct across restarts", (t) => {
  const { db, write } = fixture(t);
  const read = history(db);
  assert.equal(read("live", t0).state, "unknown");
  write(t0, { home: { state: "ok", ms: 100 } });
  write(t0 + INTERVAL, { home: { state: "slow", ms: 2100 } });
  write(t0 + 2 * INTERVAL, { home: { state: "down" } });
  write(t0 + 3 * INTERVAL, { home: { state: "down" } });
  const down = read("live", t0 + 3 * INTERVAL);
  assert.equal(down.state, "down");
  assert.equal(down.rows[0].average, 1100);
  assert.equal(down.incidents.length, 2);
  assert.equal(down.incidents[0].end, null);
  assert.equal(down.incidents[1].end, t0 + 2 * INTERVAL);
  write(t0 + 4 * INTERVAL);
  const end = t0 + 4 * INTERVAL;
  for (const period of ["live", "day", "week", "month", "quarter"]) {
    const result = read(period, end);
    assert.equal(result.state, "ok");
    assert.equal(result.incidents[0].end, end);
    assert.equal(result.rows[0].checked, 5);
    assert.equal(result.rows[0].down, 2);
    assert.equal(result.rows[0].bars[0][0], "unknown");
    assert.ok(result.rows[0].bars.some((b) => b[0] === "down"));
    assert.deepEqual(history(db)(period, end), result);
  }
  write(end + INTERVAL, { login: { state: "down" } });
  const stale = read("live", end + 5 * INTERVAL);
  assert.ok(stale.stale && stale.rows.every((r) => r.state === "unknown"));
  assert.ok(stale.incidents[0].lost);
  write(end + 6 * INTERVAL);
  assert.equal(read("quarter", end + 6 * INTERVAL).incidents[0].end, end + INTERVAL);
  assert.equal(read("quarter", end + 92 * DAY).incidents.length, 0);
});

test("public responses never include private feedback, enforce origin, request size, quota and retention", async (t) => {
  const { db, folder } = fixture(t);
  const server = createServer(db);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const body = {
    service: "study",
    kind: "slow",
    email: "private@example.test",
    description: "Private report with <script>",
  };
  const post = (data = body, site = origin) =>
    fetch(origin + "/api/reports", {
      method: "POST",
      headers: { "content-type": "application/json", origin: site },
      body: JSON.stringify(data),
    });
  assert.equal((await post(body, "https://other.example")).status, 403);
  for (const changes of [
    { email: "broken" },
    { description: "     " },
    { description: "ok" },
    { service: "__proto__" },
    { kind: "invalid" },
    { website: "bot" },
  ])
    assert.equal((await post({ ...body, ...changes })).status, 400);
  assert.equal((await post({ ...body, description: "x".repeat(8200) })).status, 413);
  const res = await post();
  assert.equal(res.status, 201);
  assert.match((await res.json()).id, /^[0-9A-F]{8}$/);
  assert.equal(db.prepare("SELECT email FROM reports").get().email, body.email);
  const cli = (...args) =>
    execFileSync(process.execPath, [path.resolve(__dirname, "../status/manage.js"), ...args], {
      encoding: "utf8",
      env: { ...process.env, STATUS_DATA_DIR: folder },
    });
  const issue = JSON.parse(cli("reports"));
  assert.equal(issue.description, body.description);
  cli("done", issue.id);
  assert.equal(cli("reports"), "");
  const planned = new Date(Date.now() + DAY),
    end = new Date(Date.now() + DAY + 3600000);
  const id = cli("schedule", planned.toISOString(), end.toISOString(), "计划维护", "Maintenance").trim();
  const result = await (await fetch(origin + "/api/status")).json();
  assert.equal(result.maintenance[0].start, planned.getTime());
  assert.doesNotMatch(JSON.stringify(result), /private|example|script|sender|email/i);
  cli("cancel", id);
  assert.equal(cli("windows"), "");
  for (const route of [
    "/api/reports",
    "/.data/status/status.sqlite",
    "/server.js",
    "/manage.js",
    "/api/status?range=constructor",
  ]) {
    assert.ok((await fetch(origin + route)).status >= 400);
  }
  for (let i = 0; i < 4; i++) assert.equal((await post()).status, 201);
  assert.equal((await post()).status, 429);
  await collect(
    db,
    async () => {
      throw Error("offline");
    },
    () => Date.now() + 92 * DAY,
  );
  assert.equal(db.prepare("SELECT COUNT(*) n FROM reports").get().n, 0);
});
