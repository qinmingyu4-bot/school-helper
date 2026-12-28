"use strict";
const { createHash } = require("node:crypto");

// Only saved-result reads and final publication can request deferral.
// Retrying either must never reissue a provider call.
class StudyResultError extends Error {
  constructor(reason) {
    super("Saved study results are temporarily unavailable.");
    this.reason = reason;
  }
}

function checkAnswer(answer, question) {
  const parts = answer?.parts, expected = question?.parts;
  if (!question || !Array.isArray(parts) || !parts.length) throw new StudyResultError("invalid");
  if (expected && (!Array.isArray(expected) || expected.length !== parts.length ||
      expected.some(id => !parts.some(part => part?.id === id)))) throw new StudyResultError("invalid");
  for (const part of parts) {
    if (!["done", "unreadable"].includes(part?.status) ||
        typeof part.text !== "string" || !part.text.trim() ||
        !Array.isArray(part.sources) || part.sources.some(source => !source || typeof source !== "object")) {
      throw new StudyResultError("invalid");
    }
  }
}

async function readResults(db, job, { forDispatch = false } = {}) {
  const found = new Map();
  const questions = forDispatch && new Map((job.questions || []).map(q => [q.id, q]));
  for (const batch of job.batches || []) {
    if (forDispatch && ((batch.results != null && !Array.isArray(batch.results)) ||
        (batch.allIds != null && !Array.isArray(batch.allIds)) ||
        (batch.status !== "done" && !Array.isArray(batch.questionIds)))) {
      throw new StudyResultError("invalid");
    }
    for (const ref of batch.results || []) {
      let result;
      try { result = await db.readMaterial(job.userId, job.courseId, ref); }
      catch (error) {
        if (!forDispatch) throw error;
        // Unknown I/O failures also fail worker readiness. Never report a raw
        // filesystem path, provider response or user content in diagnostics.
        const reason = error?.materialIssue;
        throw new StudyResultError(["missing", "corrupt"].includes(reason) ? reason : "storage");
      }
      // Historical citations may predate question inventories and part statuses.
      if (!forDispatch) {
        for (const answer of result?.answers || []) found.set(answer.id, answer);
        continue;
      }
      if (result == null) throw new StudyResultError("missing");
      if (!Array.isArray(result.answers) || !result.answers.length) throw new StudyResultError("invalid");
      for (const answer of result.answers) {
        checkAnswer(answer, questions.get(answer?.id));
        if (found.has(answer.id) || (batch.allIds && !batch.allIds.includes(answer.id)) ||
            (batch.status !== "done" && batch.questionIds.includes(answer.id))) {
          throw new StudyResultError("invalid");
        }
        found.set(answer.id, answer);
      }
    }
    if (!forDispatch) continue;
    // A partial batch keeps only unresolved IDs on its retry list.
    for (const id of batch.allIds || []) {
      if (batch.status !== "done" && batch.questionIds.includes(id)) continue;
      if (!found.has(id)) throw new StudyResultError("missing");
    }
  }
  return found;
}

function resultBackoff(now) {
  const blocked = new Map();
  return {
    prune(jobs) {
      if (!blocked.size) return;
      const active = new Set(jobs.map(job => job.id));
      for (const id of blocked.keys()) if (!active.has(id)) blocked.delete(id);
    },
    waiting(job) { return (blocked.get(job.id)?.until ?? 0) > now(); },
    clear(job) { blocked.delete(job.id); },
    storageFailed() { return [...blocked.values()].some(entry => entry.reason === "storage" || entry.reason === "publish" || entry.reason === "receipt"); },
    defer(job, { reason }) {
      const time = now(), last = blocked.get(job.id);
      if (last && time < last.until && last.reason === reason) return;
      const delay = Math.min((last?.delay || 500) * 2, 60000);
      const log = !last || last.reason !== reason || time >= last.logAt;
      blocked.set(job.id, { reason, delay, until: time + delay, logAt: log ? time + 60000 : last.logAt });
      if (log) {
        const key = createHash("sha256").update(job.id).digest("hex").slice(0, 12);
        const label = { publish: "Study publication deferred", receipt: "Study receipt conflict" }[reason];
        console.warn(label || "Study result read deferred", { key, reason, retryMs: delay });
      }
    }
  };
}

module.exports = { readResults, StudyResultError, resultBackoff };
