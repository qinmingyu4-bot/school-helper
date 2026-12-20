"use strict";
// Compare persistent private records without disclosing identifiers or user content.
const {createHash} = require("node:crypto");
const {isTerminalStudyStatus} = require("../lib/study-job-status");

function signature(state, before = false) {
  if (before && (Object.values(state.studyJobs || {}).some(job => !isTerminalStudyStatus(job.status))
    || Object.values(state.creativeJobs || {}).some(job => !["ready","failed"].includes(job.status)))) {
    throw Error("Wait for active or unknown private work");
  }
  const { sessions, ...persistent } = state;
  return createHash("sha256").update(JSON.stringify(persistent)).digest("hex");
}

module.exports = {signature};
