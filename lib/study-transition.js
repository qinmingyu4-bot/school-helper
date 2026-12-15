"use strict";
// A private marker in the application checkout survives PM2 restarts. No HTTP
// endpoint, user data or environment variables are used for coordination.
const fs = require("node:fs");
const path = require("node:path");
const directory = root => path.join(root, ".study-transition");
const paused = root => !!fs.lstatSync(directory(root), { throwIfNoEntry: false });

function admission(root) {
  let active = 0;
  async function enter(work) {
    // Check synchronously and count before the first await, including requests
    // that have not yet created a durable job. Never stop a running worker here.
    if (paused(root)) throw Object.assign(new Error("系统更新中，整套题暂缓提交和重试。请保留当前内容，稍后查看任务进度。"), { statusCode: 503 });
    active++;
    try { return await work(); }
    finally { active--; }
  }
  return { enter, busy: () => active !== 0 };
}

function watch(root, idle, interval = 500) {
  const folder = directory(root);
  const request = path.join(folder, "request");
  let checking = false;
  const timer = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const info = fs.lstatSync(folder, { throwIfNoEntry: false });
      if (!info?.isDirectory() || (info.mode & 0o077)) return;
      const token = await fs.promises.readFile(request, "utf8");
      if (!/^[a-f0-9]{48}$/.test(token)) return;
      const receipt = path.join(folder, token + "." + process.pid);
      if (fs.existsSync(receipt) || !await idle()) return;
      if (await fs.promises.readFile(request, "utf8") !== token) return;
      await fs.promises.writeFile(receipt, "idle-v1", { flag: "wx", mode: 0o600 });
    } catch {
      // Missing request during a transition or failed storage check: do not
      // acknowledge. The deployer times out without stopping this process.
    } finally { checking = false; }
  }, interval);
  timer.unref();
  return () => clearInterval(timer);
}
// Do not open the next writer on top of a pending provider receipt or
// reservation. Unknown receipts stay unknown and are never charged here.
function settled(state) {
  const canceled = new Map(), owners = new Map();
  for (const job of Object.values(state.studyJobs || {})) {
    if (job.status !== "canceled") continue;
    if (!job.id || !job.userId || canceled.has(job.id)) return false;
    canceled.set(job.id, job.userId);
    for (const batch of job.batches || []) {
      if (batch.status !== "running" || !batch.token) continue;
      if (owners.has(batch.token)) return false;
      owners.set(batch.token, job.id);
    }
  }
  const held = row => Object.values(row?.holds || {}).some(h => h.studyToken || canceled.has(h.operationId));
  if (Object.values(state.aiUsage || {}).some(user => Object.values(user.periods || {}).some(held)) ||
      Object.values(state.aiCostControl || {}).some(held)) return false;
  for (const day of Object.values(state.aiCosts || {})) {
    for (const row of Object.values(day)) {
      if (row.studyToken && row.status === "pending") return false;
      // One claim can have several receipts (answers, then review). An
      // interrupted call marked unknown is not a zero-cost rejection.
      const owner = owners.get(row.studyToken);
      if (owner && owner !== row.operationId) return false;
      if (!canceled.has(row.operationId)) continue;
      if (row.userId !== canceled.get(row.operationId) || !row.studyToken ||
          !Number.isSafeInteger(row.amountMicros) || row.amountMicros < 0 ||
          !(row.status === "calculated" || (row.status === "rejected" && row.amountMicros === 0))) return false;
    }
  }
  return true;
}

async function ledgerReady(db) {
  // A single local marker cannot attest other writers on a shared table.
  // Normal queries, task delivery and Dynamo backups remain independent.
  if (db.dynamo) return false;
  return db.local.read(settled);
}

module.exports = { directory, paused, admission, watch, settled, ledgerReady };
