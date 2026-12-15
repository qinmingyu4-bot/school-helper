"use strict";
// One-time OFFLINE inspection of the original service. Never start or stop it,
// change a checkout, restore a database or accept a path supplied by a manifest.
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs/promises");
const path = require("node:path");
const { verify } = require("../lib/local-backup");
const { settled } = require("../lib/study-transition");

function ready(state) {
  const final = new Set(["completed","failed","partial","canceled","needs_input"]);
  return settled(state) && Object.values(state.studyJobs || {}).every(job => final.has(job.status) &&
    !job.interruptions?.length && !job.batches?.some(b => b.status === "running")) &&
    Object.values(state.studySlots || {}).every(slot => slot.expiresAt <= Date.now());
}
async function verifyBootstrap(database, backup, previous, target) {
  const meta = JSON.parse(await fs.readFile(path.join(backup, "manifest.json"), "utf8"));
  if (!/^[0-9a-f]{40}$/.test(previous) || !/^[0-9a-f]{40}$/.test(target) || previous === target ||
      meta.previousCommit !== previous || meta.targetCommit !== target ||
      meta.mode !== "local" || path.resolve(database) !== meta.databaseFile) throw Error("Baseline mismatch");
  const {state} = await verify(backup);
  const current = JSON.parse(await fs.readFile(database, "utf8"));
  if (!isDeepStrictEqual(state, current)) throw Error("Database changed");
  if (!ready(current)) throw Error("Incomplete study work or unsettled usage");
}
if (require.main === module) verifyBootstrap(...process.argv.slice(2)).then(() => {
  console.log("Snapshot matches the supplied local database. Independently verify stopped writers, recovery and release approval.");
}).catch(() => {
  console.error("Initial study transition cannot proceed. Check versions, backup, jobs and ledger.");
  process.exitCode = 1;
});
module.exports = { ready, verifyBootstrap };
