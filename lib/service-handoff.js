"use strict";
// Extend 25C-3A's canceled-claim check to all operations. No reconciliation,
// retry, refund or inference that an interrupted receipt cost zero.
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && value.trim().length > 0;
function rows(value = {}) {
  if (!record(value)) throw Error("Invalid handoff state");
  const items = Object.values(value);
  if (!items.every(record)) throw Error("Invalid handoff record");
  return items;
}

function settled(state) {
  try {
    if (!record(state)) return false;
    const canceled = new Map(), owners = new Map(), seen = new Set();
    // A clean release writes zero. Never infer release just from wall time.
    if (rows(state.studySlots).some(slot => slot.expiresAt !== 0 || !validId(slot.token))) return false;
    for (const job of rows(state.studyJobs)) {
      if (!["completed", "partial", "needs_input", "canceled", "failed"].includes(job.status) ||
          !validId(job.id) || !validId(job.userId) ||
          (job.interruptions !== undefined && (!Array.isArray(job.interruptions) || job.interruptions.length))) return false;
      if (seen.has(job.id)) return false;
      seen.add(job.id);
      if (job.status === "canceled") canceled.set(job.id, job.userId);
      const tokens = job.planToken === undefined ? [] : [job.planToken];
      if (job.batches !== undefined && !Array.isArray(job.batches)) return false;
      for (const batch of job.batches || []) {
        if (batch.status === "running") {
          if (job.status !== "canceled") return false;
          tokens.push(batch.token);
        }
      }
      for (const token of tokens) {
        if (!validId(token) || owners.has(token)) return false;
        owners.set(token, job);
      }
    }
    if (rows(state.creativeJobs).some(job => !["ready", "failed", "canceled"].includes(job.status))) return false;
    const held = row => rows(row.holds).length > 0;
    if (rows(state.aiUsage).some(user => rows(user.periods).some(held)) || rows(state.aiCostControl).some(held)) return false;
    for (const day of rows(state.aiCosts)) {
      for (const row of rows(day)) {
        if (!Number.isSafeInteger(row.amountMicros) || row.amountMicros < 0 ||
            !(row.status === "calculated" || (row.status === "rejected" && row.amountMicros === 0))) return false;
        const owner = owners.get(row.studyToken);
        if (owner && (owner.id !== row.operationId || owner.userId !== row.userId)) return false;
        if (canceled.has(row.operationId) &&
            (row.userId !== canceled.get(row.operationId) || !validId(row.studyToken))) return false;
      }
    }
    return true;
  } catch { return false; }
}

// Only an in-process supervisor can ask. No public route, signal or marker.
// Do not close admission while waiting. Check idle and close synchronously in
// the same turn. A deadline is for ABANDONING the attempt, never forcing exit.
function tryHandoff({ db, drain, workers, shutdown, deadline, now = () => performance.now() }) {
  try {
    const start = now();
    if (!Number.isFinite(deadline) || !Number.isFinite(start) || start < 0 || start >= deadline ||
        db.mode !== "local" || db.local.writing !== false || drain.stopping !== false || drain.busy !== false ||
        workers.some(worker => worker.busy() !== false) ||
        !["users", "courses", "documents", "messages"].every(key => record(db.local.state?.[key])) ||
        !settled(db.local.state)) return false;
    const end = now();
    if (!Number.isFinite(end) || end < start || end >= deadline) return false;
  } catch { return false; }
  shutdown();
  return true;
}
module.exports = { tryHandoff, settled };
