"use strict";
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { directory } = require("../lib/study-transition");

function localConfig(root, runtime) {
  const { fileEnvironment } = require("../lib/file-environment");
  let contents;
  try { contents = require("node:fs").readFileSync(path.join(root, ".env"),"utf8"); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  return fileEnvironment(contents || "", runtime);
}

function instance(root) {
  const rows = JSON.parse(execFileSync("pm2", ["jlist"], {
    encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  }));
  return singleInstance(root, rows);
}

function singleInstance(root, apps) {
  // A second PM2 entry can use a different name in the same checkout.
  const rows = apps.filter(app => app.name === "studybridge" ||
    (app.pm2_env?.pm_cwd && path.resolve(app.pm2_env.pm_cwd) === root &&
      (app.pid > 0 || app.pm2_env.status !== "stopped")));
  const [app] = rows;
  if (rows.length !== 1 || app.name !== "studybridge" || app.pm2_env.exec_mode !== "fork_mode" ||
      path.resolve(app.pm2_env.pm_cwd) !== root) throw Error("No single verified StudyBridge process");
  return app;
}

function online(root, beforeStop = false) {
  const app = instance(root);
  if (!Number.isSafeInteger(app.pid) || app.pid <= 0 || app.pm2_env.status !== "online")
    throw Error("No online StudyBridge writer");
  // The service allows 15s for normal shutdown and 15s for cleanup.
  if (beforeStop && (!Number.isSafeInteger(Number(app.pm2_env.kill_timeout)) || Number(app.pm2_env.kill_timeout) <= 30000))
    throw Error("Verify the process manager shutdown timeout before switching");
  const runtime = { ...app.pm2_env, ...app.pm2_env.env };
  const config = localConfig(root, runtime);
  if ((config.STUDYBRIDGE_DB || "local") !== "local") throw Error("Shared storage needs coordinated maintenance");
  return app.pid;
}

// Serialize commands across processes. A crashed coordinator leaves a lock
// for manual inspection instead of letting a concurrent resume erase evidence.
async function exclusive(root, work) {
  const lock = directory(await fs.realpath(root)) + ".lock";
  await fs.mkdir(lock, {mode:0o700});
  try { return await work(); }
  finally { await fs.rmdir(lock); }
}

function stopWriter(root, tag, candidate, options) {
  return exclusive(root, () => stopHeldWriter(root, tag, candidate, options));
}

function transition(action, root, tag, options) {
  return exclusive(root, () => changeAdmission(action, root, tag, options));
}

// The application proves drain completion. The supervisor must separately
// confirm the same single service stopped successfully before any new writer.
async function stopHeldWriter(root, tag, candidate = false, { getPid = online, stop, inspect = instance } = {}) {
  root = await fs.realpath(root);
  const folder = directory(root);
  const info = await fs.lstat(folder);
  if (!info.isDirectory() || (info.mode & 0o077) || !/^[a-f0-9]{40}$/.test(tag)) throw Error("Invalid stop");
  const read = name => fs.readFile(path.join(folder, name), "utf8");
  if (await read("release") !== tag) throw Error("Wrong release");
  const pid = getPid(root, true);
  const held = await read("request");
  if (!/^[a-f0-9]{48}$/.test(held) || (!candidate && await read(held + "." + pid) !== "idle-v1"))
    throw Error("No verified idle process");
  const token = randomBytes(24).toString("hex");
  const request = path.join(folder, "stop." + pid);
  await fs.writeFile(request, token, {flag:"wx",mode:0o600});
  // A command may race a replacement or a new challenge while writing the
  // stop request. Leave the request in place on any unconfirmed exit.
  if (await read("release") !== tag || await read("request") !== held || getPid(root, true) !== pid)
    throw Error("Study process changed before stop");
  if (stop) await stop();
  else execFileSync("pm2", ["stop", "studybridge"], { timeout: 60000, stdio: "ignore" });
  const app = inspect(root);
  if (app.pid !== 0 || app.pm2_env.status !== "stopped" || app.pm2_env.exit_code !== 0 ||
      await read("release") !== tag || await read("request") !== held ||
      await read(token + "." + pid) !== "drained-v1") throw Error("Unconfirmed shutdown");
  await fs.unlink(request);
}

// Only the command that acquired this hold may abandon it. A resume (even
// after a PM2 restart) requires a fresh challenge and the same release tag.
async function changeAdmission(action, root, tag, { processId = online, timeout = 180000, poll = 250 } = {}) {
  if (!["hold","resume","recheck"].includes(action) || !/^[a-f0-9]{40}$/.test(tag)) throw Error("Invalid transition");
  root = await fs.realpath(root);
  const folder = directory(root);
  const owner = path.join(folder, "release");
  const holding = action === "hold";
  const pid = processId(root, true);
  const token = randomBytes(24).toString("hex");
  if (holding) await fs.mkdir(folder, {mode: 0o700});
  const request = path.join(folder, "request");
  const stillOwned = async () => await fs.readFile(owner, "utf8") === tag && await fs.readFile(request, "utf8") === token;
  const assertNoStop = async () => {
    if ((await fs.readdir(folder)).some(name => name.startsWith("stop."))) throw Error("Unconfirmed shutdown");
  };
  try {
    const info = await fs.lstat(folder);
    if (!info.isDirectory() || (info.mode & 0o077)) throw Error("Invalid transition folder");
    if (holding) await fs.writeFile(owner, tag, {flag:"wx",mode:0o600});
    if ((await fs.readFile(owner,"utf8")) !== tag) throw Error("Wrong release");
    await assertNoStop();
    const receipt = path.join(folder, token + "." + pid);
    await fs.writeFile(path.join(folder, token), token, {flag:"wx",mode:0o600});
    await fs.rename(path.join(folder, token), request);
    const until = Date.now() + timeout;
    while (true) {
      const status = await fs.readFile(receipt, "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
      });
      if (status === "idle-v1") break;
      if (Date.now() >= until) throw Error("Study queue did not drain");
      await delay(poll);
    }
    if (pid !== processId(root, true) || !await stillOwned()) throw Error("Study process changed");
    await assertNoStop();
    if (action === "resume") await fs.rm(folder, { recursive: true });
  } catch (error) {
    if (holding && await stillOwned().catch(() => false)) {
      await assertNoStop();
      await fs.rm(folder, { recursive: true, force: true });
    }
    throw error;
  }
}
if (require.main === module) {
  const [action, root, tag] = process.argv.slice(2, 5);
  const stopping = action === "stop" || action === "stop-candidate";
  const work = stopping ? stopWriter(root, tag, action === "stop-candidate") : transition(action, root, tag);
  work.catch(() => {
    console.error("Study transition not confirmed. Check pause state, single-process health, queued tasks and usage before retrying.");
    process.exitCode = 1;
  });
}
module.exports = { singleInstance, instance, online, transition, stopWriter };
