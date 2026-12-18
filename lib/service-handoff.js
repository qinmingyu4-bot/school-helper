"use strict";
// Extend 25C-3A's canceled-claim check to all operations. No reconciliation,
// retry, refund or inference that an interrupted receipt cost zero.
function settled(state) {
  const canceled = new Map(), owners = new Map();
  for (const job of Object.values(state.studyJobs || {})) {
    if (!["completed", "partial", "needs_input", "canceled", "failed"].includes(job.status)) return false;
    if (job.status !== "canceled") continue;
    if (!job.id || !job.userId || canceled.has(job.id)) return false;
    canceled.set(job.id, job.userId);
    for (const batch of job.batches || []) {
      if (batch.status !== "running" || !batch.token) continue;
      if (owners.has(batch.token)) return false;
      owners.set(batch.token, job.id);
    }
  }
  if (Object.values(state.creativeJobs || {}).some(job => !["ready", "failed", "canceled"].includes(job.status))) return false;
  const held = row => Object.keys(row?.holds || {}).length > 0;
  if (Object.values(state.aiUsage || {}).some(user => Object.values(user.periods || {}).some(held)) ||
      Object.values(state.aiCostControl || {}).some(held)) return false;
  for (const day of Object.values(state.aiCosts || {})) {
    for (const row of Object.values(day)) {
      if (!Number.isSafeInteger(row.amountMicros) || row.amountMicros < 0 ||
          !(row.status === "calculated" || (row.status === "rejected" && row.amountMicros === 0))) return false;
      // One claim can have several receipts (answers, then review). An
      // interrupted call marked unknown is not a zero-cost rejection.
      const owner = owners.get(row.studyToken);
      if (owner && owner !== row.operationId) return false;
      if (!canceled.has(row.operationId)) continue;
      if (row.userId !== canceled.get(row.operationId) || !row.studyToken) return false;
    }
  }
  return true;
}

// Only an in-process supervisor can ask. No public route, signal or marker.
// Do not close admission while waiting. Check idle and close synchronously in
// the same turn. A deadline is for ABANDONING the attempt, never forcing exit.
function tryHandoff({ db, drain, workers, shutdown, deadline, now = () => performance.now() }) {
  if (!Number.isFinite(deadline) || now() >= deadline || db.mode !== "local" ||
      !db.local.state || db.local.writing || drain.stopping || drain.busy ||
      workers.some(worker => worker.busy())) return false;
  try {
    if (!settled(db.local.state) || now() >= deadline) return false;
  } catch { return false; }
  shutdown();
  return true;
}
module.exports = { tryHandoff, settled };
