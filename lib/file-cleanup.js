"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const files = require("./material-files");

const valid = value => typeof value === "string" && value.length > 0;
function creativeDirectory(file, userId, jobId) {
  if (!valid(userId) || !valid(jobId) || !/^[\w-]{1,100}$/.test(jobId)) throw Error("Invalid creative job ID.");
  return path.join(path.dirname(file), "creative-files", files.hash(userId), jobId);
}

// Record only exact identifiers, in the same JSON rename that drops their
// references. A repeated deletion gets a new token, even for the same ID.
function stage(state, userId, courseId, ids, jobId = null) {
  if (!ids.length && jobId === null) return;
  const row = { userId, courseId, ids, jobId, nonce: randomUUID() };
  const key = files.hash(JSON.stringify(row));
  (state.pendingFileDeletes ||= {})[key] = row;
  return key;
}

function checkJobKeys(state, userId, id) {
  for (const [key, job] of Object.entries(state.creativeJobs || {})) {
    if (job?.userId === userId && job.id === id && key !== id) {
      throw Object.assign(Error("Creative job key mismatch."), { statusCode: 409 });
    }
  }
}

async function removeJob(file, userId, id, journal) {
  const directory = creativeDirectory(file, userId, id);
  await files.checkDirectory(path.dirname(file), directory);
  const remove = () => fs.rm(directory, { recursive: true, force: true });
  if (journal) await journal.removeCreative(files.hash(userId) + "/" + id + "/", remove);
  else await remove();
}

async function clean(file, state, key, journal) {
  const row = state.pendingFileDeletes[key];
  const { userId, courseId, ids, jobId } = row;
  if (files.hash(JSON.stringify(row)) !== key || !valid(userId) || !valid(courseId) ||
      !Array.isArray(ids) || !ids.every(valid) || (jobId !== null && courseId !== "_creative")) {
    throw Error("Invalid cleanup record.");
  }
  // A replacement or a displaced record must never lose its bytes.
  if (jobId !== null) {
    checkJobKeys(state, userId, jobId);
    if (!state.creativeJobs?.[jobId]) await removeJob(file, userId, jobId, journal);
  }
  const remaining = new Set(ids);
  for (const item of Object.values(state.materials || {})) {
    if (item?.userId === userId && item.courseId === courseId) remaining.delete(item.id);
  }
  for (const id of remaining) {
    if (state.materials?.[userId + "#" + courseId + "#" + id]) continue;
    await files.remove(file, userId, courseId, id).catch(() => files.remove(file, userId, courseId, id));
  }
}

async function resume(local, only) {
  if (!only && !await local.read(s => s.pendingFileDeletes)) return;
  const done = local.writer.completedFileDeletes;
  const errors = [];
  await local.write(async state => {
    const pending = state.pendingFileDeletes || {};
    for (const key of only ? [only] : Object.keys(pending)) {
      if (done.has(key) || !Object.hasOwn(pending, key)) continue;
      try {
        await clean(local.file, state, key, local.journal);
        done.add(key);
      } catch (error) { errors.push(error); }
    }
  }, { tables: ["pendingFileDeletes","materials","creativeJobs"], skipSave: () => true });
  if (errors.length) throw errors[0];
}

module.exports = { stage, resume, creativeDirectory, removeJob, checkJobKeys };
