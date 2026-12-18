"use strict";
// Loopback only. Each block has a fresh fixture, full synthetic storage and one
// warm-up cycle. Do not turn timings from this runner into production budgets.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const size = 4 * 1024 * 1024;
const rounds = 5;
const names = ["login", "chat", "schedule", "note"];

function instrument() {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.LOCAL_DB_FILE, path.join(process.cwd(), "sample.json"));
  const { load } = JSON.parse(process.argv[2]);
  assert.ok(["candidate", "remediation"].includes(load));
  const source = path.resolve(__dirname, "../../..", load);
  assert.ok(!require("node:fs").existsSync(path.join(source, ".env")));
  const delay = monitorEventLoopDelay({ resolution: 10 });
  let initial;
  process.on("message", message => {
    if (message === "start" || message === "baseline") {
      delay.enable();
      initial = process.cpuUsage();
    } else if (message === "end") {
      delay.disable();
      const cpu = process.cpuUsage(initial);
      // Only fixed numeric fields, exclusively inside this temporary block.
      require("node:fs").writeFileSync("totals.json", JSON.stringify({
        cpuMs: (cpu.user + cpu.system) / 1000,
        peakMiB: process.resourceUsage().maxRSS / 1024,
        loop95Ms: delay.percentile(95) / 1e6
      }), { flag: "wx", mode: 0o600 });
    }
  });
  if (load === "candidate") {
    // The private IPC listener installed by the shared fixture keeps Node
    // alive. Confirm real drain completion before closing that test channel.
    const lifecycle = require(path.join(source, "lib/service-drain"));
    const create = lifecycle.createServiceDrain;
    lifecycle.createServiceDrain = (...args) => {
      const service = create(...args);
      const stop = service.stop;
      service.stop = options => {
        const done = stop(options);
        done.then(() => process.send("flushed"), () => process.send("failed"));
        return done;
      };
      return service;
    };
  }
  require(path.join(source, "tests/fixtures/observation-http.cjs"));
}

async function block(load, enabled) {
  const dir = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP, "study-ab-"));
  const file = path.join(dir, "sample.json");
  const empty = { users: {}, sessions: {}, emailIndex: {}, courses: {}, documents: {}, messages: {},
    syntheticPadding: "a".repeat(size) };
  await fs.writeFile(file, JSON.stringify(empty), { mode: 0o600 });
  const child = fork(__filename, [JSON.stringify({ load })], {
    cwd: dir, execArgv: [], silent: true, env: {
      PATH: process.env.PATH, NODE_ENV: "test", PORT: "0", LOCAL_DB_FILE: file, STUDYBRIDGE_DB: "local",
      LOCAL_DB_BACKUP_DISABLED: "true", REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false",
      SESSION_SECRET: "local-throwaway-observation", WEB_PUSH_WORKER_DISABLED: "true",
      MAILBOX_SYNC_DISABLED: "true", OPENAI_API_KEY: "fixture", OPENAI_WEB_SEARCH: "false"
    }
  });
  child.stdout.resume();
  child.stderr.resume();
  const exit = once(child, "exit");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 90000);
  const command = action => {
    const next = once(child, "message").then(([v]) => v);
    if (action) child.send(action);
    return Promise.race([next, exit.then(() => { throw Error("Fixture ended early"); })]);
  };
  try {
    const port = await command();
    assert.ok(Number.isInteger(port) && port > 0);
    const base = "http://127.0.0.1:" + port;
    async function post(route, body, cookie = "") {
      const response = await fetch(base + route, { method: "POST", redirect: "error",
        headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.ok, true, "fixture status " + response.status + " on " + route.split("/").pop());
      return { text: await response.text(), cookie: response.headers.get("set-cookie")?.split(";")[0] };
    }
    const credentials = { email: "local@example.test", password: "Test-Only-567890!" };
    const user = await post("/api/auth/register", { ...credentials, name: "Example", passwordConfirm: credentials.password });
    const course = JSON.parse((await post("/api/courses", { name: "Sample" }, user.cookie)).text).course;
    const route = "/api/courses/" + course.id;
    async function cycle(i) {
      const samples = [];
      let at = performance.now();
      const mark = () => { const now = performance.now(); samples.push(now - at); at = now; };
      const { cookie } = await post("/api/auth/login", credentials);
      mark();
      const answer = await post(route + "/chat", { stream: true, message: "TEST_ONLY_" + i, mode: "guided" }, cookie);
      assert.ok(answer.text.includes("event: delta") && answer.text.includes("event: done") && !answer.text.includes("event: error"));
      mark();
      const schedule = await post("/api/schedule/import", { timeZone: "UTC", items: [
        { kind: "DDL", title: "task" + i, startsAt: "2030-05-0" + (i + 1) + "T15:00" }
      ] }, cookie);
      assert.equal(JSON.parse(schedule.text).saved, 1);
      mark();
      const note = await post(route + "/notes", { title: "note" + i }, cookie);
      assert.ok(JSON.parse(note.text).document.id);
      mark();
      return samples;
    }
    await cycle(0);
    assert.equal(await command(enabled ? "start" : "baseline"), enabled);
    const samples = [];
    for (let i = 1; i <= rounds; i++) samples.push(await cycle(i));
    assert.equal(await command("end"), enabled);
    const totals = JSON.parse(await fs.readFile(path.join(dir, "totals.json"), "utf8"));
    if (enabled) {
      const snapshot = await command("snapshot");
      assert.doesNotMatch(JSON.stringify(snapshot), /example\.test|TEST_ONLY_|Test-Only-/);
      for (const name of names) {
        const rows = snapshot.windows.map(w => w.business[name]).filter(Boolean);
        for (const key of ["total", "valid", "success"]) {
          assert.equal(rows.reduce((n, r) => n + r[key], 0), rounds, name + "." + key);
        }
        assert.ok(rows.every(r => !r.loss && !r.aborted && !r.failed));
      }
      assert.equal(await command("stop"), false);
    }
    if (load === "candidate") {
      const flushed = command();
      child.kill("SIGINT");
      assert.equal(await flushed, "flushed");
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(child.exitCode, null);
      assert.equal(child.connected, true);
      child.disconnect();
    } else {
      child.disconnect();
      child.kill("SIGINT");
    }
    assert.deepEqual(await exit, [0, null]);
    assert.ok((await fs.stat(file)).size >= size);
    const state = JSON.parse(await fs.readFile(file, "utf8"));
    const docs = Object.values(state.documents);
    assert.equal(docs.filter(doc => doc.type === "Schedule").length, rounds + 1);
    assert.equal(docs.filter(doc => doc.blankNote).length, rounds + 1);
    assert.equal(Object.keys(state.messages).length, (rounds + 1) * 2);
    console.log("verified exit", load, enabled, "sessions", Object.keys(state.sessions).length);
    return { samples, totals };
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exit;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const q = (values, fraction) => +values.slice().sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1].toFixed(2);
async function run() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_REF, "refs/heads/codex/step25c3g-readiness-20261218");
  assert.equal(process.env.GITHUB_WORKFLOW, "Isolated StudyBridge handoff");
  for (const load of ["candidate", "remediation"]) {
    const groups = [[], []];
    for (const enabled of [false, true, true, false, true, false, false, true]) {
      groups[Number(enabled)].push(await block(load, enabled));
    }
    groups.forEach((blocks, enabled) => {
      const stats = blocks.flatMap(b => b.samples);
      const result = Object.fromEntries(names.map((name, i) => [name, [.5, .95].map(f => q(stats.map(row => row[i]), f))]));
      const costs = Object.fromEntries(Object.keys(blocks[0].totals).map(key =>
        [key, q(blocks.map(b => b.totals[key]), .5)]));
      console.log("measured", load, enabled, JSON.stringify({ n: stats.length, ...result, ...costs }));
    });
  }
}
if (process.send) instrument();
else run().catch(error => { console.error(error); process.exitCode = 1; });
