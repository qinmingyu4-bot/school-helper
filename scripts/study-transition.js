"use strict";
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { directory } = require("../lib/study-transition");

function localConfig(root, runtime) {
  const { fileEnvironment } = require("./release-backup");
  let contents;
  try { contents = require("node:fs").readFileSync(path.join(root, ".env"),"utf8"); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  return fileEnvironment(contents || "", runtime);
}

function online(root) {
  const rows = JSON.parse(execFileSync("pm2", ["jlist"], {
    encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  })).filter(app => app.name === "studybridge");
  const [app] = rows;
  if (rows.length !== 1 || !Number.isSafeInteger(app.pid) || app.pid <= 0 ||
      app.pm2_env.status !== "online" || app.pm2_env.exec_mode !== "fork_mode" ||
      path.resolve(app.pm2_env.pm_cwd) !== root) throw Error("No single verified StudyBridge process");
  const runtime = { ...app.pm2_env, ...app.pm2_env.env };
  const config = localConfig(root, runtime);
  if ((config.STUDYBRIDGE_DB || "local") !== "local") throw Error("Shared storage needs coordinated maintenance");
  return app.pid;
}

// Only the command that acquired this hold may abandon it. A resume (even
// after a PM2 restart) requires a fresh challenge and the same release tag.
async function transition(action, root, tag, { processId = online, timeout = 180000, poll = 250 } = {}) {
  if (!["hold","resume"].includes(action) || !/^[a-f0-9]{40}$/.test(tag)) throw Error("Invalid transition");
  root = await fs.realpath(root);
  const folder = directory(root);
  const owner = path.join(folder, "release");
  const holding = action === "hold";
  const pid = processId(root);
  if (holding) await fs.mkdir(folder, {mode: 0o700});
  try {
    const info = await fs.lstat(folder);
    if (!info.isDirectory() || (info.mode & 0o077)) throw Error("Invalid transition folder");
    if (holding) await fs.writeFile(owner, tag, {flag:"wx",mode:0o600});
    if ((await fs.readFile(owner,"utf8")) !== tag) throw Error("Wrong release");
    const token = randomBytes(24).toString("hex");
    const receipt = path.join(folder, token + "." + pid);
    await fs.writeFile(path.join(folder, token), token, {flag:"wx",mode:0o600});
    await fs.rename(path.join(folder, token), path.join(folder, "request"));
    const until = Date.now() + timeout;
    while (true) {
      const status = await fs.readFile(receipt, "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
      });
      if (status === "idle-v1") break;
      if (Date.now() >= until) throw Error("Study queue did not drain");
      await delay(poll);
    }
    if (pid !== processId(root) || (await fs.readFile(owner,"utf8")) !== tag ||
        (await fs.readFile(path.join(folder, "request"), "utf8")) !== token) throw Error("Study process changed");
    if (!holding) await fs.rm(folder, { recursive: true });
  } catch (error) {
    if (holding) await fs.rm(folder, { recursive: true, force: true });
    throw error;
  }
}
if (require.main === module) transition(...process.argv.slice(2, 5)).catch(() => {
  console.error("Study transition not confirmed. Check pause state, single-process health, queued tasks and usage before retrying.");
  process.exitCode = 1;
});
module.exports = { online, transition };
