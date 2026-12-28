"use strict";
const { AsyncLocalStorage } = require("node:async_hooks");
const attempt = new AsyncLocalStorage();
const { settledMicros } = require("./ai-cost-reconciliation");

// Reset the retry budget independently of accounting. A failed prerequisite
// can mark dependent batches failed before they have ever been dispatched.
function requestRetry(item, counter) {
  if (item[counter] > 0 || item.resuming || item.draft) item.manualRetry = true;
  item[counter] = 0;
  delete item.resuming;
}

function describeAttempt(job, batch, token) {
  const item = batch || job;
  const number = batch ? batch.attempts : job.planningAttempts;
  const kind = item.resuming || number > 1 ? "automatic" : item.manualRetry ? "manual" : "initial";
  return { token, createdAt: job.createdAt, batchId: batch?.id || "plan", kind, retry: kind !== "initial" };
}

// Only the owner of a stopped or expired lease can leave this marker.
// Never clear reservations by user or job alone: sibling batches can still run.
function interrupt(job, item, token) {
  if (!token) return;
  (job.interruptions ||= []).push(token);
  delete item.manualRetry;
  item.resuming = true;
}

async function reconcile(db, job) {
  const tokens = new Set(job.interruptions);
  const matches = h => h.operationId === job.id && tokens.has(h.studyToken);
  // Check all affected UTC days before changing any reservation. On a conflict
  // remember the receipt, not its contents: a guard may expire before the
  // account is reconciled, and a restart must not bypass that check.
  const holds = [];
  const owned = (row, id, token) => row.id === id && row.userId === job.userId &&
    row.operationId === job.id && row.studyToken === token;
  const conflict = job.receiptConflict;
  if (conflict) {
    const { day, id, token } = conflict;
    const row = await db.getStudyCost(day, id);
    if (!tokens.has(token) || !row || !owned(row, id, token)) return job;
    if (!row.status || settledMicros(row) === null) return job;
  }
  for (const day of await db.studyGuardDays(job.createdAt, tokens)) {
    const key = "guard:" + day;
    const state = await db.getAiCostControl(key);
    for (const [id, hold] of Object.entries(state?.holds || {})) {
      if (!tokens.has(hold.studyToken)) continue;
      const row = await db.getStudyCost(day, id);
      // A saved answer can resume independent review without regenerating
      // the answer. A missing or disputed generation must stay on hold.
      const draft = row?.studyBatchId && job.batches?.find(b => b.id === row.studyBatchId)?.draft;
      const pendingGeneration = row?.status === "pending" && (row.amountMicros != null || (row.studyBatchId && !draft));
      if (!matches(hold) || !row || !owned(row, id, hold.studyToken) || pendingGeneration ||
          (row.status !== "pending" && (!row.status || settledMicros(row) === null))) {
        return db.updateStudyJob(job.userId, job.courseId, job.id, current => {
          if (!current.interruptions?.includes(hold.studyToken)) return null;
          current.receiptConflict = { day, id, token: hold.studyToken };
          return current;
        });
      }
      holds.push({ key, id, row, token: hold.studyToken });
    }
  }
  for (const { key, id, row, token } of holds) {
    if (row?.status === "pending") await db.markAiCostUnresolved(row);
    await db.changeAiCostControl(key, current => {
      const old = current?.holds[id];
      if (!old || !matches(old) || old.studyToken !== token) return undefined;
      // Preserve exposure in the daily budget even without a receipt.
      const amount = row?.amountMicros ?? old.amount;
      current.userSpent[old.account] = (current.userSpent[old.account] || 0) + amount;
      current.spent += amount;
      delete current.holds[id];
      return current;
    });
  }
  const hasHold = state => Object.values(state?.periods || {}).some(p => Object.values(p.holds).some(matches));
  if (hasHold(await db.getAiUsage(job.userId))) {
    await db.changeAiUsage(job.userId, state => {
      for (const period of Object.values(state.periods)) {
        for (const [id, hold] of Object.entries(period.holds)) if (matches(hold)) delete period.holds[id];
      }
      return state;
    });
  }
  return db.updateStudyJob(job.userId, job.courseId, job.id, current => {
    if (conflict && current.receiptConflict?.id === conflict.id) delete current.receiptConflict;
    current.interruptions = (current.interruptions || []).filter(token => !tokens.has(token));
    return current;
  });
}
module.exports = { attempt, interrupt, reconcile, requestRetry, describeAttempt };
