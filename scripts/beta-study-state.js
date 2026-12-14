"use strict";
// Read only. Called by the deployment shell with stdout captured locally.
// Keep changing sessions, analytics and runtime counters out of this comparison.
const fs = require("node:fs");
const crypto = require("node:crypto");
function signature(state, before) {
  if (before) {
    const busy = (table, statuses) => Object.values(table || {}).some(job => statuses.includes(job.status));
    if (busy(state.studyJobs, ["accepting","queued","planning","running"]) ||
        busy(state.creativeJobs, ["preparing","generating","checking"])) throw Error("Wait for running tasks");
  }
  const sum = crypto.createHash("sha256");
  const fields = ["courses","documents","messages","courseNotes","officeProjects","creativeJobs",
    "directMessages","materials","studyJobs","billing","aiUsage","coAdminPlus","invites","uploadStorage"];
  for (const table of fields) sum.update(table).update(JSON.stringify(state[table] || {}));
  for (const user of Object.values(state.users || {})) sum.update(JSON.stringify([user.id,user.role,user.membershipTier]));
  return sum.digest("hex");
}
if (require.main === module) {
  try {
    const file = "/var/lib/studybridge-beta/beta.json";
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024 ** 2) throw Error();
    const state = JSON.parse(fs.readFileSync(file));
    process.stdout.write(signature(state, process.argv[2] === "before"));
  } catch {
    process.stderr.write("Beta study state requires review.\n");
    process.exitCode = 1;
  }
}
module.exports = {signature};
