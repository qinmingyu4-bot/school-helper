"use strict";
// Standalone inspection of an authorized offline copy. Do not start the app,
// load .env, call providers, change receipts or print identifiers and content.
const { createHash } = require("node:crypto");
const { constants } = require("node:fs");
const fs = require("node:fs/promises");
const { settledMicros } = require("../lib/ai-cost-reconciliation");

const present = value => typeof value === "string" && value.trim() !== "";

function personalReservation(periods, row) {
  const groups = Object.values(periods || {}).map(period => period.holds || {});
  // Only legacy rows without a key can fall back to the study operation.
  if (row?.holdId == null) {
    const matches = present(row?.studyToken) && present(row.operationId) ?
      groups.flatMap(Object.values).filter(h => h.studyToken === row.studyToken && h.operationId === row.operationId) : [];
    return {personalHold: matches.length === 1, mismatch: matches.length > 1};
  }
  if (!present(row.holdId)) return {personalHold:false, mismatch:true};
  const exact = groups.filter(entries => Object.hasOwn(entries, row.holdId));
  if (exact.length !== 1) return {personalHold:false, mismatch:exact.length > 1};
  // Interactive holds may lack an operation ID. Never use a sibling attempt.
  const hold = exact[0][row.holdId];
  const match = !!hold && typeof hold === "object" && !Array.isArray(hold) &&
    (hold.studyToken ?? null) === (row.studyToken ?? null) &&
    (hold.operationId != null ? hold.operationId === row.operationId : !row.studyToken);
  return {personalHold:match, mismatch:!match};
}

function reviewCosts(state) {
  const ledger = state?.aiCosts;
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) throw Error("Missing ledger");
  const result = {records:0, calculated:0, rejected:0, unresolved:[]};
  for (const [day, rows] of Object.entries(ledger)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !rows || typeof rows !== "object" || Array.isArray(rows))
      throw Error("Invalid ledger day");
    for (const [id, row] of Object.entries(rows)) {
      result.records++;
      const match = row?.id === id && row?.startedAt?.slice(0,10) === day;
      if (match && settledMicros(row) !== null) {
        if (row.status === "rejected") result.rejected++;
        else result.calculated++;
        continue;
      }
      const owner = state.studyJobs?.[row?.operationId]?.userId;
      const guard = state.aiCostControl?.["guard:"+day]?.holds?.[id];
      const {personalHold, mismatch} = personalReservation(state.aiUsage?.[row?.userId]?.periods, row);
      const conflict = !match || mismatch || (owner && owner !== row.userId) || (guard?.studyToken &&
        (guard.studyToken !== row.studyToken || guard.operationId !== row.operationId));
      result.unresolved.push({
        reference: createHash("sha256").update(JSON.stringify([day,id])).digest("hex").slice(0,16),
        day, study:row?.source === "study", status:row?.status === "pending" ? "pending" : "unknown",
        hasRequestId:present(row?.providerRequestId), hasResponseId:present(row?.providerResponseId),
        providerHold:!!guard, personalHold, identityConflict:!!conflict,
        inconsistentAmount:row?.amountMicros != null
      });
    }
  }
  return result;
}

async function inspect(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw Error("Expected a regular file");
    return reviewCosts(JSON.parse(await handle.readFile("utf8")));
  } finally { await handle.close(); }
}

if (require.main === module) inspect(process.argv[2]).then(report => {
  console.log(JSON.stringify(report));
  if (report.unresolved.length) process.exitCode = 2;
}).catch(() => {
  console.error("Cannot inspect the offline AI cost ledger.");
  process.exitCode = 1;
});
module.exports = {reviewCosts};
