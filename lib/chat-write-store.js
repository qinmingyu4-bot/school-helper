"use strict";
const conversations = require("../shared/study").courseConversations;
const { general } = require("../shared/study").chatSpaces;
const materialCommit = require("./material-commit");

const missing = () => Object.assign(new Error("Conversation not found."), { statusCode: 404 });
const stale = () => Object.assign(new Error("Study task changed; retry."), { code: "StudyClaimLost", statusCode: 409 });

function courseRequired(guard, userId, courseId) {
  if (!guard) return false; // Legacy low-level callers can work without a parent.
  if (guard.id !== courseId || (guard.userId && guard.userId !== userId)) throw missing();
  return courseId !== general.id || guard.chatType !== general.chatType;
}
function checkCourse(course, userId, courseId) {
  if (course?.userId !== userId || course.id !== courseId) throw missing();
}
async function courseChecks(store, guard, userId, courseId) {
  if (!courseRequired(guard, userId, courseId)) return [];
  const pk = "USER#" + userId, sk = "COURSE#" + courseId;
  const course = await store.get(pk, sk, { consistent: true });
  checkCourse(course, userId, courseId);
  return [{ pk, sk, expectedData: course, checkOnly: true }];
}
function checkConversation(previous, id) {
  if (previous?.deletedAt || !previous && id !== conversations.DEFAULT_ID) throw missing();
}
function attachmentMaterials(id, attachments) {
  return [
    { id: "STUDYSOURCE#" + id, value: attachments.map(({ dataUrl, figures, ...item }) => item) },
    { id, value: attachments }
  ];
}
function checkClaim(current, job, batch) {
  if (!current || current.id !== job.id || current.userId !== job.userId || current.courseId !== job.courseId ||
      current.conversationId !== job.conversationId || current.status !== job.status ||
      (current.retryGeneration || 0) !== (job.retryGeneration || 0) ||
      (job.status === "planning" && current.planToken !== job.planToken)) throw stale();
  if (batch) {
    const live = current.batches?.find(item => item.id === batch.id);
    if (live?.status !== "running" || live.token !== batch.token) throw stale();
  }
}
function checkLocalParents(state, job) {
  const { userId, courseId, conversationId } = job;
  checkCourse(state.courses[courseId], userId, courseId);
  checkConversation(state.conversations?.[conversations.key(userId, courseId, conversationId)], conversationId);
}
async function studyParentChecks(store, job) {
  const { userId, courseId, conversationId } = job;
  const pk = "USER#" + userId, sk = "COURSE#" + courseId + "#CONV#" + conversationId;
  const [checks, conversation] = await Promise.all([
    courseChecks(store, { id: courseId }, userId, courseId),
    store.get(pk, sk, { consistent: true })
  ]);
  checkConversation(conversation, conversationId);
  return [...checks, { pk, sk, checkOnly: true, ...(conversation ? { expectedData: conversation } : { createOnly: true }) }];
}

// An alias or a sibling batch may advance the revision without invalidating
// this claim. Re-read and verify the claim before each conditional retry.
async function saveStudyMaterial(db, userId, courseId, materials, job, batch) {
  if (job.userId !== userId || job.courseId !== courseId) throw stale();
  if (!db.dynamo) return materialCommit.saveLocal(db.local, userId, courseId, materials, state => {
    checkLocalParents(state, job);
    checkClaim(state.studyJobs?.[job.id], job, batch);
  });
  for (let attempt = 0; attempt < 8; attempt++) {
    const [checks, current] = await Promise.all([studyParentChecks(db.dynamo, job), db.getStudyJob(userId, courseId, job.id)]);
    checkClaim(current, job, batch);
    checks.push({ pk: "USER#" + userId, sk: "COURSE#" + courseId + "#STUDYJOB#" + job.id, checkOnly: true, expectedData: current });
    try { return await materialCommit.saveCloud(db.dynamo, userId, courseId, materials, checks); }
    catch (error) { if (error.code !== "TransactionCanceledException" || attempt === 7) throw error; }
  }
}
function checkMessageJob(current, record, guard) {
  const user = record.role === "user";
  if (!current || current.userId !== record.userId || current.courseId !== record.courseId ||
      current.conversationId !== record.conversationId || current.id !== record.studyJobId ||
      (user ? current.messageId : current.assistantId) !== record.id ||
      current.status !== (user ? "accepting" : "running")) throw stale();
  if (guard) checkClaim(current, guard);
}

// A replay can reuse a saved question. It cannot replace its files or use
// the same ID to update another conversation. A resumed answer may improve.
function replay(old, record) {
  if (!old) return false;
  if (!record.studyJobId || old.studyJobId !== record.studyJobId || old.userId !== record.userId ||
      old.courseId !== record.courseId || old.conversationId !== record.conversationId ||
      old.role !== record.role || old.createdAt !== record.createdAt) throw stale();
  return old.role === "user";
}
async function saveMessage(db, record, { courseGuard, jobGuard, attachments = [] } = {}) {
  const { userId, courseId, studyJobId } = record, id = record.conversationId || conversations.DEFAULT_ID;
  const defaultChat = { id, userId, courseId, kind: "conversation", title: "默认对话", createdAt: record.createdAt };
  if (attachments.length && (!record.attachmentRef?.startsWith("CHAT#") || !record.attachmentRef.endsWith("#" + record.id))) {
    throw new Error("Invalid message attachment reference.");
  }
  const files = attachments.length ? attachmentMaterials(record.attachmentRef, attachments) : [];
  if (!db.dynamo) {
    const materials = [];
    const change = state => {
      if (courseRequired(courseGuard, userId, courseId)) checkCourse(state.courses[courseId], userId, courseId);
      const key = conversations.key(userId, courseId, id), previous = state.conversations?.[key];
      checkConversation(previous, id);
      if (replay(state.messages[record.id], record)) return state.messages[record.id];
      if (studyJobId) checkMessageJob(state.studyJobs?.[studyJobId], record, jobGuard);
      materials.push(...files);
      (state.conversations ||= {})[key] = conversations.touch(previous || defaultChat, record);
      state.messages[record.id] = record;
      return record;
    };
    if (!files.length && !studyJobId) {
      return db.local.write(change, { batch: true, tables: ["courses", "conversations", "messages"] });
    }
    return materialCommit.saveLocal(db.local, userId, courseId, materials, change);
  }
  const pk = "USER#" + userId, prefix = "COURSE#" + courseId;
  const sk = prefix + "#MSG#" + record.createdAt + "#" + record.id, convKey = prefix + "#CONV#" + id;
  for (let attempt = 0; attempt < 8; attempt++) {
    const [checks, previous, old, job] = await Promise.all([
      courseChecks(db.dynamo, courseGuard, userId, courseId),
      db.dynamo.get(pk, convKey, { consistent: true }),
      studyJobId ? db.dynamo.get(pk, sk, { consistent: true }) : null,
      studyJobId ? db.getStudyJob(userId, courseId, studyJobId) : null
    ]);
    checkConversation(previous, id);
    if (replay(old, record)) return old;
    if (studyJobId) {
      checkMessageJob(job, record, jobGuard);
      checks.push({ pk, sk: prefix + "#STUDYJOB#" + studyJobId, checkOnly: true, expectedData: job });
    }
    const writes = [
      { pk, sk, type: "message", data: record, ...(old ? { expectedData: old } : { createOnly: true }) },
      { pk, sk: convKey, type: "conversation", data: conversations.touch(previous || defaultChat, record),
        ...(previous ? { expectedData: previous } : { createOnly: true }) },
      ...checks
    ];
    try {
      await materialCommit.saveCloud(db.dynamo, userId, courseId, files, writes);
      return record;
    } catch (error) {
      if (error.code !== "TransactionCanceledException" || attempt === 7) throw error;
    }
  }
}

module.exports = { saveMessage, checkCourse, courseRequired, courseChecks, checkLocalParents, studyParentChecks, saveStudyMaterial };
