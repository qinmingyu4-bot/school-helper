"use strict";

// Unknown states are neither schedulable nor confirmed terminal.
const isActiveStudyJob = (job) => ["accepting", "queued", "planning", "running"].includes(job.status);
const isTerminalStudyStatus = (status) => ["completed", "partial", "needs_input", "canceled", "failed"].includes(status);
module.exports = { isActiveStudyJob, isTerminalStudyStatus };
