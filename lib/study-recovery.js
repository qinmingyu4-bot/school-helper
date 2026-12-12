"use strict";
const { AsyncLocalStorage } = require("node:async_hooks");
const attempt = new AsyncLocalStorage();

// Only the owner of a stopped or expired lease can leave this marker.
// Never clear reservations by user or job alone: sibling batches can still run.
function interrupt(job, item, token) {
  if (!token) return;
  (job.interruptions ||= []).push(token);
  item.resuming = true;
}

async function reconcile(db, job) {
  const tokens = new Set(job.interruptions);
  const matches = h => h.operationId === job.id && tokens.has(h.studyToken);
  const now = Date.now();
  // Guard reservations live for ten minutes and may straddle UTC midnight.
  for (const time of [now, now - 86400000]) {
    const day = new Date(time).toISOString().slice(0, 10);
    const key = "guard:" + day;
    const state = await db.getAiCostControl(key);
    for (const [id, hold] of Object.entries(state?.holds || {})) {
      if (!matches(hold)) continue;
      const row = await db.getStudyCost(day, id);
      if (row && (row.userId !== job.userId || row.operationId !== job.id || row.studyToken !== hold.studyToken)) continue;
      if (row?.status === "pending") await db.markAiCostUnresolved(row);
      await db.changeAiCostControl(key, current => {
        const old = current?.holds[id];
        if (!old || !matches(old)) return undefined;
        // Preserve exposure in the daily budget even without a receipt.
        const amount = row?.amountMicros ?? old.amount;
        current.userSpent[old.account] = (current.userSpent[old.account] || 0) + amount;
        current.spent += amount;
        delete current.holds[id];
        return current;
      });
    }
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
    current.interruptions = (current.interruptions || []).filter(token => !tokens.has(token));
    return current;
  });
}
module.exports = { attempt, interrupt, reconcile };
