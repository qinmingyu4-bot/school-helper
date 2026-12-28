"use strict";
// Offline, read-only. Never clear a claim in the source database or backup.
// External admission, stopped writers and the restore drill are separate checks.
const { isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { verify } = require("../lib/local-backup");
const { stoppedReady: ready } = require("../lib/study-transition");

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
