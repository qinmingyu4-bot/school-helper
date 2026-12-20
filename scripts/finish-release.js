"use strict";
// Final check after all optional configuration restarts. A failed check must
// leave the existing hold in place. Never print PM2 state or configuration.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { homedir } = require("node:os");
const { directory } = require("../lib/study-transition");
const { fileEnvironment } = require("./release-backup");
const { online, transition } = require("./study-transition");

function check(ok) {
  if (!ok) throw Error("Release not confirmed");
}
function savedProcess(live, rows) {
  const matches = rows.filter(row => row.name === "studybridge");
  const saved = matches[0];
  check(matches.length === 1 && saved.pm_cwd === live.pm_cwd && saved.pm_exec_path === live.pm_exec_path &&
    saved.exec_mode === live.exec_mode && saved.kill_timeout === live.kill_timeout);
  // PM2 can return success after a dump write error. Check the actual file.
  const env = app => ({ ...app, ...app.env });
  const before = env(live), after = env(saved);
  for (const key of new Set([...Object.keys(live.env), ...Object.keys(saved.env)])) {
    if(before[key]!==after[key])console.error("SBI env mismatch",typeof before[key],typeof after[key], JSON.stringify(before[key])===JSON.stringify(after[key]));check(before[key] === after[key]);
  }
}

async function finish(tag) {
  const root = fs.realpathSync(".");
  const run = (cmd, ...args) => execFileSync(cmd, args, {
    encoding: "utf8", timeout: 15000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  });
  const pid = online(root, true);
  function current() {
    check(run("git", "rev-parse", "HEAD").trim() === tag &&
      !run("git", "status", "--porcelain", "--untracked-files=no").trim() &&
      fs.readFileSync(path.join(directory(root), "release"), "utf8") === tag && online(root, true) === pid);
    return pid;
  }
  current();
  const app = JSON.parse(run("pm2", "jlist")).find(row => row.name === "studybridge" && row.pid === pid);
  const live = app.pm2_env;
  const env = fileEnvironment(fs.readFileSync(".env", "utf8"), { ...live, ...live.env });
  const port = Number(env.PORT || 3000);
  check(Number.isInteger(port) && port > 0 && port <= 65535);
  async function probe(route) {
    const response = await fetch("http://127.0.0.1:" + port + route, { redirect: "error", signal: AbortSignal.timeout(5000) });
    check(response.ok);
    return response;
  }
  const health = await (await probe("/api/health")).json();
  check(health.ok === true && health.db === "local" && health.schedulePush?.configured === true &&
    health.schedulePush.workerEnabled === true);
  check(Buffer.from(await (await probe("/app.js")).arrayBuffer()).equals(fs.readFileSync("public/app.js")));
  current();
  run("pm2", "save");
  const dump = path.join(process.env.PM2_HOME || path.join(homedir(), ".pm2"), "dump.pm2");
  savedProcess(live, JSON.parse(fs.readFileSync(dump, "utf8")));
  await transition("resume", root, tag, { processId: current });
}

if (require.main === module) finish(process.argv[2]).catch(e => { console.error("SBI type",e.name, e.stack.match(/finish-release[.]js:[0-9]+/g));
  console.error("Final release check failed. Maintain isolation and inspect the active process, saved configuration and hold.");
  process.exitCode = 1;
});
module.exports = { savedProcess };
