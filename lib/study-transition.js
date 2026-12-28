"use strict";
// A private marker in the application checkout survives PM2 restarts. No HTTP
// endpoint, user data or environment variables are used for coordination.
const { isDeepStrictEqual } = require("node:util");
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

// Bootstrap and ordinary handovers must agree on terminal state, slots
// and claim ownership. Only the offline verifier can supply reviewed exceptions.
const batchStates = new Set(["pending","running","done","failed","canceled"]);
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const claim = new RegExp("^" + uuid + ":" + uuid + "$");

function ready(state, noCalls = []) {
  const { isTerminalStudyStatus } = require("./study-job-status");
  const now = Date.now();
  if (!settled(state) || !Array.isArray(noCalls)) return false;
  const slots = Object.values(state.studySlots || {});
  if (!slots.every(s => Number.isSafeInteger(s.expiresAt) && s.expiresAt >= 0 && s.expiresAt <= now)) return false;
  const stale = new Map();
  for (const [key,job] of Object.entries(state.studyJobs || {})) {
    if (!isTerminalStudyStatus(job.status) || job.receiptConflict || (job.interruptions != null &&
        (!Array.isArray(job.interruptions) || job.interruptions.length))) return false;
    if (job.batches != null && !Array.isArray(job.batches)) return false;
    for (const b of job.batches || []) {
      if (!batchStates.has(b.status)) return false;
      if (b.status !== "running") continue;
      // Legacy cancel left a running child under a terminal parent. An
      // expired lease by itself cannot establish who owned it or its costs.
      if (job.status !== "canceled" || key !== job.id || !/^task_[0-9a-f]{40}$/.test(key) ||
          !/^b[1-9][0-9]*$/.test(b.id) || !Number.isSafeInteger(b.attempts) || b.attempts <= 0 ||
          !Number.isSafeInteger(b.leaseUntil) || b.leaseUntil <= 0 || b.leaseUntil >= now ||
          typeof b.token !== "string" || !claim.test(b.token) || stale.has(b.token)) return false;
      stale.set(b.token, {batch: b.id});
    }
  }
  if (!stale.size) return !noCalls.length;
  if (!slots.length || !slots.every(s => s.expiresAt === 0 && claim.test(s.token))) return false;
  // settled() has checked every matching row, including sibling receipts,
  // holds, ownership and unknown amounts. Require actual receipt evidence.
  const seen = new Set();
  for (const [day,rows] of Object.entries(state.aiCosts || {})) {
    for (const [id,row] of Object.entries(rows)) {
      const item = stale.get(row.studyToken);
      if (!item) continue;
      if (!id || row.id !== id || seen.has(id) || row.source !== "study" || row.payer !== "user" ||
          row.startedAt?.slice(0,10) !== day || !Number.isFinite(Date.parse(row.finishedAt)) ||
          !(Date.parse(row.startedAt) <= Date.parse(row.finishedAt)) || Date.parse(row.finishedAt) > now ||
          (row.studyBatchId != null && row.studyBatchId !== item.batch)) return false;
      seen.add(id);
      item.billed = true;
    }
  }
  // No trace can mean a call never left this host. Never assume that from
  // absence alone. Only accept the exact independently reviewed no-call set.
  const missing = [...stale].filter(([,item]) => !item.billed).map(([token]) => token).sort();
  return isDeepStrictEqual(missing, [...noCalls].sort());
}

// The running queue can drain while other features are still serving traffic.
// At the stopped-writer boundary, every producer must have settled or stopped.
// Historical unknown amounts are not active reservations and stay untouched.
function stoppedReady(state, noCalls) {
  const reserved = row => Object.keys(row?.holds || {}).length > 0;
  if (Object.values(state.aiCostControl || {}).some(reserved) ||
      Object.values(state.aiUsage || {}).some(u => Object.values(u.periods || {}).some(reserved)) ||
      Object.values(state.aiCosts || {}).some(day => Object.values(day).some(r => r.status === "pending"))) return false;
  return ready(state, noCalls);
}

async function ledgerReady(db) {
  // A single local marker cannot attest other writers on a shared table.
  // Normal queries, task delivery and Dynamo backups remain independent.
  if (db.dynamo) return false;
  return db.local.read(state => ready(state));
}

// A later successful save clears lastSaveFailed but does not restore the
// mutation that failed. Only attest an error-free local writer lifetime.
// The separate checks for non-local storage are unchanged.
function canConfirmSaves(db) {
  return Boolean(db?.dynamo) || (db?.local?.saveFailures === 0 && db.local.lastSaveFailed === false);
}

// Only a fully drained process may attest a stop. A normal signal outside
// a deployment needs no marker and must not create one.
async function acknowledgeStop(root, db) {
  const folder = directory(root);
  const info = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory() || (info.mode & 0o077)) throw Error("Invalid transition folder");
  const token = await fs.promises.readFile(path.join(folder, "stop." + process.pid), "utf8")
    .catch(e => { if (e.code !== "ENOENT") throw e; });
  if (token === undefined) return;
  if (!canConfirmSaves(db)) throw Error("Local save history requires review");
  if (!/^[a-f0-9]{48}$/.test(token)) throw Error("Invalid stop request");
  await fs.promises.writeFile(path.join(folder, token + "." + process.pid), "drained-v1", {flag:"wx",mode:0o600});
}

module.exports = { canConfirmSaves, acknowledgeStop, directory, paused, admission, watch, settled, ready, stoppedReady, ledgerReady };
