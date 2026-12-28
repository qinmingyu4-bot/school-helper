"use strict";

function readyBatch(job) {
  return job.batches.find(batch => batch.status === "pending" &&
    batch.dependencies.every(id => job.batches.some(other => other.id === id && other.status === "done")));
}

// A new task joins at creation time, never at the head of every queue.
// Count live claims across all courses. Rank only dispatchable work for each
// owner, but still visit every job for authorization, recovery and settlement.
// This is a snapshot preference. The slot and revision guards decide claims.
function dispatchOrder(jobs, deferred, now = Date.now()) {
  const owners = new Map(), housekeeping = [], ready = [];
  for (const job of jobs) {
    const owner = owners.get(job.userId) || { active: 0, last: 0, count: 0 };
    owners.set(job.userId, owner);
    const dispatched = job.lastDispatch || 0;
    owner.last = Math.max(owner.last, dispatched);
    const leased = job.status === "planning" && job.leaseUntil >= now;
    if (leased) owner.active++;
    let expired = job.status === "planning" && !leased;
    for (const batch of job.batches || []) {
      if (batch.status !== "running") continue;
      if (batch.leaseUntil >= now) owner.active++;
      else expired = true;
    }
    if (!deferred.waiting(job) && (job.status === "queued" || expired ||
        (job.status === "running" && readyBatch(job)))) {
      ready.push({ job, owner, since: dispatched || Date.parse(job.createdAt) || 0 });
    } else housekeeping.push(job);
  }
  ready.sort((a, b) => a.since - b.since || a.job.createdAt.localeCompare(b.job.createdAt));
  for (const item of ready) {
    item.rank = item.owner.active + item.owner.count++;
    item.turn = Math.max(item.since, item.owner.last);
  }
  ready.sort((a, b) => a.rank - b.rank || a.turn - b.turn);
  return housekeeping.concat(ready.map(item => item.job));
}

module.exports = { dispatchOrder, readyBatch };
