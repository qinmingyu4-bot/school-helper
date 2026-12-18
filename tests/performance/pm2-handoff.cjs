"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const net = require("node:net");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = promisify(execFile);
const { backupRelease } = require("../../scripts/release-backup");
const { verifyRollback } = require("../../scripts/verify-code-rollback");
const materials = require("../../lib/material-files");

async function freePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(check, timeout = 15000) {
  const deadline = performance.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(50);
  } while (performance.now() < deadline);
  throw Error("deadline");
}

async function seed(file) {
  const data = { users: {}, sessions: {}, courses: {}, documents: {}, messages: {}, emailIndex: {}, invites: {},
    authCodes: {}, materials: {}, communityPosts: {}, classmates: {}, classmateRequests: {}, directMessages: {} };
  const unit = 1024 * 1024;
  const part = Math.floor(243.25 * unit / 187);
  for (let i = 0; i < 187; i++) {
    const id = "fixture" + i;
    const reference = await materials.write(file, "sample", "course", id, { text: "s".repeat(part - 11) });
    data.materials["sample#course#" + id] = { id, userId: "sample", courseId: "course", file: reference };
  }
  const creative = path.join(path.dirname(file), "creative-files", materials.hash("sample"), "art");
  await fs.mkdir(creative, { recursive: true });
  for (let i = 0; i < 11; i++) await fs.writeFile(path.join(creative, String(i)), Buffer.alloc(Math.floor(7.69 * unit / 11), 7));
  data.padding = "";
  data.padding = "d".repeat(4.75 * unit - Buffer.byteLength(JSON.stringify(data, null, 2)));
  await fs.writeFile(file, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
}

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_WORKFLOW, "Isolated StudyBridge handoff");
  process.umask(0o077);
  const source = path.resolve(__dirname, "../..");
  const previous = "202584b30a379cd677bd7bd52db96dcd57f585f9";
  const target = process.env.GITHUB_SHA;
  assert.equal((await run("git", ["rev-parse", "HEAD"], { cwd: path.join(source, "legacy") })).stdout.trim(), previous);
  const temp = process.env.RUNNER_TEMP;
  const tools = path.join(temp, "handoff-tools");
  const pm = path.join(tools, "node_modules/.bin/pm2");
  const nginx = path.join(tools, "unpacked/usr/sbin/nginx");
  const dir = await fs.mkdtemp(path.join(temp, "sb-"));
  const at = (...parts) => path.join(dir, ...parts);
  const file = at("data", "fixture.json");
  const port = await freePort(), front = await freePort();
  assert.notEqual(port, front);
  const origin = "http://127.0.0.1:" + front;
  const env = { HOME: dir, PATH: process.env.PATH, PM2_HOME: at("pm2"), SB_DRILL_ROOT: dir,
    NODE_ENV: "test", NODE_PATH: path.join(source, "node_modules"), PORT: String(port),
    LOCAL_DB_FILE: file, STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true",
    REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false",
    SESSION_SECRET: "fixture-only-local-session", MAILBOX_SYNC_DISABLED: "true", WEB_PUSH_WORKER_DISABLED: "true" };
  const pm2 = async (...args) => (await run(pm, args, { cwd: dir, env, timeout: 30000 })).stdout;
  const status = async () => {
    const rows = JSON.parse(await pm2("jlist"));
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.name, "studybridge");
    assert.equal(row.pm2_env.exec_mode, "fork_mode");
    assert.equal(row.pm2_env.kill_timeout, 15000);
    return row;
  };
  const read = name => fs.readFile(at(name), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const ask = async ms => {
    await fs.writeFile(at("next"), String(ms));
    await fs.rename(at("next"), at("request"));
    const answer = await until(() => read("answer"));
    await fs.unlink(at("answer"));
    return answer;
  };
  const api = (url, opts) => fetch(origin + url, { signal: AbortSignal.timeout(30000), ...opts });
  const register = key => api("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Synthetic", email: key + "@example.test", password: "Study-Test-943!", passwordConfirm: "Study-Test-943!" }) });
  const ready = async expected => {
    await until(async () => {
      try {
        const res = await api("/api/auth/config");
        return res.ok && (await res.json()).emailVerificationRequired === false;
      } catch { return false; }
    });
    const row = await status();
    assert.ok(row.pid > 0 && row.pm2_env.status === "online");
    assert.equal(await read("capability-" + row.pid), expected);
    return row.pid;
  };
  const stop = async pid => {
    await pm2("stop", "studybridge");
    const row = await status();
    assert.equal(row.pid, 0);
    assert.equal(row.pm2_env.status, "stopped");
    assert.equal(await read("signal-" + pid), "INT");
    assert.equal(await read("exit-" + pid), "0");
  };
  let proxy, active = false;
  const results = {};
  const phase = name => console.log("drill " + name);
  try {
    phase("synthetic-data");
    const space = await fs.statfs(dir);
    assert.ok(space.bavail * space.bsize > 2 * 1024 ** 3);
    await seed(file);
    await fs.writeFile(at("release"), "legacy");
    await fs.writeFile(at("nginx.conf"), [
      "worker_processes 1;", "error_log stderr crit;", "pid nginx.pid;", "events { worker_connections 64; }",
      "http { access_log off; client_body_temp_path body; proxy_temp_path proxy; fastcgi_temp_path fcgi; uwsgi_temp_path uwsgi; scgi_temp_path scgi;",
      "server { listen 127.0.0.1:" + front + "; location / { proxy_pass http://127.0.0.1:" + port + ";",
      "proxy_next_upstream off; proxy_buffering off; proxy_read_timeout 45s; } } }"
    ].join("\n"));
    await run(nginx, ["-t", "-p", dir + "/", "-e", "stderr", "-c", "nginx.conf"], { env, cwd: dir });
    proxy = spawn(nginx, ["-p", dir + "/", "-e", "stderr", "-c", "nginx.conf", "-g", "daemon off;"],
      { env, cwd: dir, stdio: "ignore" });
    phase("legacy-start");
    active = true;
    await pm2("start", path.join(source, "tests/fixtures/pm2-isolated.cjs"), "--name", "studybridge", "--cwd", dir,
      "--kill-timeout", "15000", "--no-autorestart");
    const legacy = await ready("legacy");
    const user = await register("old");
    assert.equal(user.status, 201);
    const id = (await user.json()).user.id;
    const cookie = user.headers.get("set-cookie").split(";")[0];
    const me = async () => {
      const res = await api("/api/me", { headers: { cookie } });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).user.id, id);
    };
    assert.equal(await ask(200), "unsupported");
    await me();
    assert.equal((await status()).pid, legacy);
    phase("legacy-refused-and-still-live");
    // ONLY this harness can know it is the only caller. Finish all traffic
    // and let background writes finish before a separate cold transition.
    await sleep(1000);
    const start = performance.now();
    await stop(legacy);
    const backup = at("before");
    const manifest = await backupRelease({ root: source, directory: backup, env, previousCommit: previous, targetCommit: target });
    assert.equal(manifest.materialFiles.length, 187);
    assert.equal(manifest.privateFiles["creative-files"].length, 11);
    await fs.writeFile(at("release"), "candidate");
    await pm2("restart", "studybridge", "--update-env");
    const planned = await ready("drain");
    assert.notEqual(planned, legacy);
    await me();
    results.coldMs = Math.round(performance.now() - start);
    phase("planned-idle-handoff");
    assert.equal((await status()).pm2_env.autorestart, false);
    const prepared = performance.now();
    assert.equal(await ask(5000), "accepted");
    await until(() => read("flushed-" + planned));
    // PM2 may keep IPC open after listener close. Only ask it to stop once
    // shutdown has settled. Never let a different process inherit the action.
    const afterDrain = await status();
    if (afterDrain.pid !== 0) {
      assert.equal(afterDrain.pid, planned);
      await pm2("stop", "studybridge");
    }
    assert.equal((await status()).pid, 0);
    assert.equal(await read("exit-" + planned), "0");
    await pm2("restart", "studybridge", "--update-env");
    const next = await ready("drain");
    assert.notEqual(next, planned);
    await me();
    results.plannedMs = Math.round(performance.now() - prepared);
    phase("candidate-busy");
    await fs.writeFile(at("armed"), "1");
    const pending = register("new");
    pending.catch(() => {});
    await until(() => read("writing"));
    assert.equal(await ask(100), "busy");
    const config = await api("/api/auth/config");
    assert.equal(config.status, 200);
    await config.arrayBuffer();
    assert.equal((await status()).pid, next);
    // Separate SIGINT stress test, intentionally while a synthetic write is
    // pending. The real PM2 sends the signal; the fixture adds 2300ms of I/O.
    phase("pm2-sigint-under-load");
    const signal = performance.now();
    await stop(next);
    assert.equal(await read("flushed-" + next), "ok");
    const created = await pending;
    assert.equal(created.status, 201);
    const newId = (await created.json()).user.id;
    results.slowStopMs = Math.round(performance.now() - signal);
    assert.ok(results.slowStopMs >= 2300);
    const state = JSON.parse(await fs.readFile(file));
    assert.equal(Object.keys(state.users).length, 2);
    assert.ok(state.users[id] && state.users[newId]);
    phase("verify-and-rollback");
    const rollback = performance.now();
    const recovery = await verifyRollback({ root: source, backup, previous, target, env });
    assert.equal(Object.keys(JSON.parse(await fs.readFile(path.join(recovery, "database.json"))).users).length, 2);
    assert.equal(Object.keys(JSON.parse(await fs.readFile(path.join(backup, "database.json"))).users).length, 1);
    await fs.writeFile(at("release"), "legacy");
    await pm2("restart", "studybridge", "--update-env");
    const restored = await ready("legacy");
    await me();
    const newSession = await api("/api/me", { headers: { cookie: created.headers.get("set-cookie").split(";")[0] } });
    assert.equal((await newSession.json()).user.id, newId);
    const oldFiles = require(path.join(source, "legacy/lib/material-files"));
    for (const item of Object.values(state.materials)) await oldFiles.read(file, item.userId, item.courseId, item.id, item.file);
    results.rollbackMs = Math.round(performance.now() - rollback);
    phase("repeat-restart");
    await sleep(350);
    await pm2("restart", "studybridge", "--update-env");
    const repeated = await ready("legacy");
    assert.notEqual(repeated, restored);
    await me();
    await sleep(350);
    await stop(repeated);
    console.log("verified pm2/nginx " + JSON.stringify(results));
  } finally {
    if (proxy && proxy.exitCode === null && !proxy.signalCode) {
      const closed = once(proxy, "exit");
      proxy.kill("SIGQUIT");
      await closed;
    }
    if (active) await pm2("kill");
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch(error => {
  // Do not print command output, process tables, environment or fixture data.
  const line = String(error.stack).split("\n").find(row => /pm2-handoff\.cjs:\d+/.test(row));
  console.error("Isolated rehearsal failed", error.code || error.name, line?.match(/cjs:(\d+)/)?.[1] || "setup");
  process.exitCode = 1;
});
