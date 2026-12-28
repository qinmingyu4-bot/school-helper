"use strict";
const { general } = require("../shared/study").chatSpaces;
const scheduleBatch = require("./schedule-batch");

// Limit in-flight cloud reads per operation, never the number of results.
// A failed read stops new dispatch. Already started requests may still settle.
const readConcurrency = 16;
async function mapReads(rows, read) {
  const result = new Array(rows.length);
  let next = 0;
  async function worker() {
    while (next < rows.length) {
      const index = next++;
      try { result[index] = await read(rows[index]); }
      catch (error) { next = rows.length; throw error; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(rows.length, readConcurrency) }, worker));
  return result;
}

function localCourses(state, userId) {
  return Object.values(state.courses).filter(course => course.userId === userId)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function localScheduleDocuments(state, userId, courses) {
  if (!courses.length) return [];
  const groups = new Map(courses.map(course => [course.id, []]));
  for (const doc of Object.values(state.documents)) {
    if (doc?.userId === userId && state.documents[doc.id] === doc && scheduleBatch.isScheduleDocument(doc)) {
      groups.get(doc.courseId)?.push(doc);
    }
  }
  return [...groups.values()].flatMap(rows =>
    rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
}

// The directory prefix already covers all children. Keep just the required
// projection while paging. Never reuse this read for a guarded mutation.
async function cloudCourses(db, userId, onDocument, onMessage) {
  const courses = [], partition = "USER#" + userId;
  await db.dynamo.queryEach(partition, "COURSE#", ({ pk, sk, data }) => {
    if (!data || pk !== partition) return;
    // Old directory rows may lack the redundant owner. Children may not.
    if (!data.kind && data.id && sk === "COURSE#" + data.id &&
        (data.userId == null || data.userId === userId)) {
      courses.push(data);
      return;
    }
    if (data.userId !== userId || !data.courseId) return;
    const base = "COURSE#" + data.courseId;
    if (data.id && sk === base + "#DOC#" + data.id) onDocument(data);
    else if (onMessage && sk.startsWith(base + "#MSG#")) onMessage(data);
  });
  return courses;
}

async function cloudStats(db, userId) {
  const documents = new Map(), messages = new Map();
  const count = table => ({ courseId }) => table.set(courseId, (table.get(courseId) || 0) + 1);
  const courses = await cloudCourses(db, userId, count(documents), count(messages));
  const total = table => courses.reduce((n, { id }) => n + (table.get(id) || 0), 0);
  return { courses: courses.length, documents: total(documents), messages: total(messages) + (messages.get(general.id) || 0) };
}

async function scheduleRows(db, userId, { includeSamples }) {
  const visible = course => includeSamples || !course.sampleDocumentIds;
  if (!db.dynamo && db.local) return db.local.read(state => {
    const courses = localCourses(state, userId).filter(visible);
    return { courses, documents: localScheduleDocuments(state, userId, courses) };
  });
  if (db.dynamo?.queryEach) {
    const groups = new Map();
    const courses = (await cloudCourses(db, userId, doc => {
      if (!scheduleBatch.isScheduleDocument(doc)) return;
      if (!groups.has(doc.courseId)) groups.set(doc.courseId, []);
      groups.get(doc.courseId).push(doc);
    })).filter(visible);
    // Verify membership before fetching any external body. Preserve directory
    // order and the original Dynamo sort order within each course.
    const selected = courses.flatMap(course => groups.get(course.id) || []);
    return { courses, documents: await mapReads(selected, doc => db.hydrateDocument(doc)) };
  }
  const courses = (await db.listCourses(userId)).filter(visible);
  return { courses, documents: await db.listScheduleDocuments(userId, courses) };
}

module.exports = { mapReads, localCourses, localScheduleDocuments, cloudStats, scheduleRows };
