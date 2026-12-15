"use strict";
// Offline, read-only. Never clear a claim in the source database or backup.
// External admission, stopped writers and the restore drill are separate checks.
const { isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { verify } = require("../lib/local-backup");
const { settled } = require("../lib/study-transition");

const final = new Set(["completed","failed","partial","canceled","needs_input"]);
const batchStates = new Set(["pending","running","done","failed","canceled"]);
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const claim = new RegExp("^" + uuid + ":" + uuid + "$");

function ready(state, noCalls = []) {
  const now = Date.now();
  if (!settled(state) || !Array.isArray(noCalls)) return false;
  const slots = Object.values(state.studySlots || {});
  if (!slots.every(s => Number.isSafeInteger(s.expiresAt) && s.expiresAt >= 0 && s.expiresAt <= now)) return false;
  const stale = new Map();
  for (const [key,job] of Object.entries(state.studyJobs || {})) {
    if (!final.has(job.status) || (job.interruptions != null &&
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

async function verifyBootstrap(database, backup, previous, target, reviewFile) {
  const meta = JSON.parse(await fs.readFile(path.join(backup, "manifest.json"), "utf8"));
  if (!/^[0-9a-f]{40}$/.test(previous) || !/^[0-9a-f]{40}$/.test(target) || previous === target ||
      meta.previousCommit !== previous || meta.targetCommit !== target ||
      meta.mode !== "local" || path.resolve(database) !== meta.databaseFile) throw Error("Baseline mismatch");
  const {state,db} = await verify(backup);
  const current = JSON.parse(await fs.readFile(database, "utf8"));
  if (!isDeepStrictEqual(state, current)) throw Error("Database changed");
  let noCalls = [];
  if (reviewFile !== undefined) {
    const stat = await fs.lstat(reviewFile);
    if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid()) throw Error("Private review required");
    const review = JSON.parse(await fs.readFile(reviewFile, "utf8"));
    if (review.databaseSha256 !== createHash("sha256").update(db).digest("hex") ||
        review.previousCommit !== previous || review.targetCommit !== target ||
        !Array.isArray(review.verifiedNoProviderCall) || !review.verifiedNoProviderCall.length) throw Error("Review mismatch");
    noCalls = review.verifiedNoProviderCall;
  }
  if (!ready(current, noCalls)) throw Error("Incomplete study work or unsettled usage");
}
if (require.main === module) verifyBootstrap(...process.argv.slice(2)).then(() => {
  console.log("Snapshot matches the supplied local database. Independently verify stopped writers, recovery and release approval.");
}).catch(() => {
  console.error("Initial study transition cannot proceed. Check versions, backup, jobs and ledger.");
  process.exitCode = 1;
});
module.exports = { ready, verifyBootstrap };
