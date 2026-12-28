"use strict";
const files = require("./material-files");
const cleanup = require("./file-cleanup");
const scheduleBatch = require("./schedule-batch");
const noteRemoval = require("./note-removal");
const { isTerminalStudyStatus } = require("./study-job-status");

function matches(item, userId, courseId) {
  return item.userId === userId && item.courseId === courseId;
}

// The visible record, its children and every file reference share one commit.
// Queue the physical cleanup behind that commit and protect any intervening reuse.
async function removeLocal(local, userId, courseId, prefixes, detach) {
  let token;
  await local.write(state => {
    if (detach && !detach(state)) return null;
    const entries = [];
    for (const [key, item] of Object.entries(state.materials || {})) {
      if (!matches(item, userId, courseId)) continue;
      if (!prefixes.some(prefix => item.id === prefix.replace(/#$/, "") || item.id.startsWith(prefix))) continue;
      if (key !== userId + "#" + courseId + "#" + item.id) throw Error("Material owner mismatch.");
      entries.push(item.id);
      delete state.materials[key];
    }
    token = cleanup.stage(state, userId, courseId, entries);
    return Boolean(detach || token);
  }, { skipSave: changed => !changed, ...(!detach && { tables: ["materials","pendingFileDeletes"] }) });
  if (token) await cleanup.resume(local, token);
}

function childKey(prefix, item) {
  switch (item.kind) {
    case "removedNote": return noteRemoval.sortKey(item);
    case "courseNotes": return item.sk?.startsWith(prefix + "NOTES#") ? item.sk : null;
    case "gradePlan": return prefix + "GRADES";
    case "learningState": return prefix + "LEARNING";
    case "learningQuiz": return prefix + "QUIZ#" + item.id;
    case "message": return prefix + "MSG#" + item.createdAt + "#" + item.id;
    case "conversation": return prefix + "CONV#" + item.id;
    case "studyJob": return prefix + "STUDYJOB#" + item.id;
    case "document": return prefix + "DOC#" + item.id;
    default: return null;
  }
}

// Each batch verifies that a retry is still cleaning a detached record.
// Eight deletions also fit when each existing item is near the 400 KB limit.
async function clearChildren(store, parent, children) {
  let batch = [];
  for (const group of children) {
    if (batch.length + group.length > 8) {
      await store.transactPut([parent, ...batch]);
      batch = [];
    }
    batch.push(...group);
  }
  if (batch.length) await store.transactPut([parent, ...batch]);
}

async function removeCloud(store, userId, courseId, prefixes, documentId) {
  const pk = "USER#" + userId, course = "COURSE#" + courseId;
  const sk = documentId ? course + "#DOC#" + documentId : course;
  const before = await store.get(pk, sk, { consistent: true });
  if (before) {
    if (before.userId !== userId || before.id !== (documentId || courseId) || (documentId && before.courseId !== courseId)) return;
    try {
      const writes = [{ pk, sk, deleteOnly: true, expectedData: before }];
      const marker = documentId && noteRemoval.marker(before);
      if (marker) writes.push({ pk, sk: marker.sk, type: marker.data.kind, data: marker.data });
      if (!documentId || scheduleBatch.isScheduleDocument(before)) writes.push(scheduleBatch.guardWrite(userId));
      await store.transactPut(writes);
    } catch (error) {
      if (error.code === "TransactionCanceledException") {
        if (!error.cancellationReasons?.some(reason => ["ConditionalCheckFailed", "TransactionConflict"].includes(reason.Code))) throw error;
        throw Object.assign(new Error("课程或文档刚刚发生变化，请刷新后重试。"), { statusCode: 409 });
      }
      // An interrupted response may follow a successful commit. Never
      // attempt cleanup on uncertainty while a parent is still visible.
      if (await store.get(pk, sk, { consistent: true })) throw error;
    }
  }

  // A retry after a partial cleanup may already have no parent.
  const parent = { pk, sk, checkOnly: true, createOnly: true };
  const childPrefix = course + (documentId ? "#NOTES#" + documentId + "#" : "#");
  async function cleanup() {
    const children = [];
    for (const item of await store.query(pk, childPrefix)) {
      if (!matches(item, userId, courseId)) continue;
      const key = documentId ? item.sk : childKey(childPrefix, item);
      if (!key?.startsWith(childPrefix)) continue;
      const group = [{ pk, sk: key, deleteOnly: true }];
      if (!documentId && item.kind === "studyJob") {
        group[0].expectedData = item;
        // The queue is global. Never delete another owner's entry by ID.
        if (!isTerminalStudyStatus(item.status)) {
          const queueKey = "JOB#" + item.id;
          const queued = await store.get("STUDY_QUEUE", queueKey, { consistent: true });
          if (queued && matches(queued, userId, courseId)) {
            group.push({ pk: "STUDY_QUEUE", sk: queueKey, expectedData: queued, deleteOnly: true });
          }
        }
      }
      children.push(group);
    }
    await clearChildren(store, parent, children);
    const materials = "MATERIAL#" + userId + "#" + courseId;
    for (const prefix of prefixes) {
      const rows = await store.query(materials, prefix);
      await clearChildren(store, parent, rows.filter(row => row.sk?.startsWith(prefix))
        .map(row => [{ pk: materials, sk: row.sk, deleteOnly: true }]));
    }
  }
  try { await cleanup(); }
  catch (error) {
    if (await store.get(pk, sk, { consistent: true })) throw error;
    await cleanup();
  }
}

module.exports = {
  async deleteCourse(userId, courseId) {
    if (this.dynamo) return removeCloud(this.dynamo, userId, courseId, [""]);
    return removeLocal(this.local, userId, courseId, [""], state => {
      if (state.courses[courseId]?.userId !== userId || state.courses[courseId]?.id !== courseId) return false;
      delete state.courses[courseId];
      for (const collection of [state.learningStates, state.learningQuizzes, state.gradePlans, state.courseNotes, state.removedNotes,
        state.studyJobs, state.conversations, state.documents, state.messages]) {
        for (const [key, item] of Object.entries(collection || {})) {
          if (matches(item, userId, courseId)) delete collection[key];
        }
      }
      return true;
    });
  },

  async deleteDocument(userId, courseId, documentId) {
    if (!documentId) return;
    const prefixes = ["DOC#" + documentId + "#", "DOCFILE#" + documentId + "#",
      "STUDYINDEX#" + files.hash(JSON.stringify("doc:" + documentId)) + "#"];
    if (this.dynamo) return removeCloud(this.dynamo, userId, courseId, prefixes, documentId);
    return removeLocal(this.local, userId, courseId, prefixes, state => {
      const doc = state.documents[documentId], course = state.courses[courseId];
      if (!doc || doc.id !== documentId || !matches(doc, userId, courseId) || (course && course.userId !== userId)) return false;
      const marker = noteRemoval.marker(doc);
      if (marker) (state.removedNotes ||= {})[marker.key] = marker.data;
      delete state.documents[documentId];
      for (const [key, note] of Object.entries(state.courseNotes || {})) {
        if (matches(note, userId, courseId) && note.documentId === documentId) delete state.courseNotes[key];
      }
      return true;
    });
  },

  async deleteMaterials(userId, courseId, prefix = "") {
    if (!this.dynamo) return removeLocal(this.local, userId, courseId, [prefix]);
    const pk = "MATERIAL#" + userId + "#" + courseId;
    for (const row of await this.dynamo.query(pk, prefix)) {
      if (row.sk?.startsWith(prefix)) await this.dynamo.delete(pk, row.sk);
    }
  }
};
