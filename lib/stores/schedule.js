"use strict";

const scheduleBatch = require("../schedule-batch");
const scheduleManagement = require("../schedule-management");
const importedCourses = require("../import-courses");

module.exports = {
  async getAcademicCalendar(key) {
    if (this.dynamo) return this.dynamo.get("ACADEMIC_CALENDAR", key, { consistent: true });
    return this.local.read((state) => state.academicCalendars?.[key] || null);
  },

  async putAcademicCalendar(key, calendar) {
    if (this.dynamo) return this.dynamo.put("ACADEMIC_CALENDAR", key, "academicCalendar", calendar);
    return this.local.write((state) => {
      state.academicCalendars ||= {};
      state.academicCalendars[key] = calendar;
    });
  },

  async ensureImportedCourses(userId, names, term) {
    if (!Array.isArray(names) || names.length > 200) throw new Error("课程数量无效。");
    if (!this.dynamo) return this.local.write((state) => {
      const result = importedCourses.prepareCourses(userId, names, Object.values(state.courses), term);
      result.createdCourses.forEach((course) => { state.courses[course.id] = course; });
      return result;
    }, { skipSave: (result) => !result.createdCourses.length });
    const createdCourses = [], matched = new Map();
    // Limit transactions to 80 course records plus the shared import guard.
    for (let offset = 0; offset < names.length; offset += 80) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const pk = `USER#${userId}`, sk = "SCHEDULE#IMPORT";
        const guard = await this.dynamo.get(pk, sk, { consistent: true });
        const result = importedCourses.prepareCourses(userId, names.slice(offset, offset + 80), await this.listCourses(userId), term, names);
        if (result.createdCourses.length) {
          const writes = result.createdCourses.map((course) => ({ pk, sk: `COURSE#${course.id}`, type: "course", data: course, createOnly: true }));
          writes.push({ pk, sk, type: "scheduleImportGuard", data: { version: result.createdCourses[0].id }, ...(guard ? { expectedData: guard } : { createOnly: true }) });
          try { await this.dynamo.transactPut(writes); }
          catch (error) { if (error.code === "TransactionCanceledException" && attempt < 3) continue; throw error; }
        }
        createdCourses.push(...result.createdCourses);
        result.courses.forEach((course) => matched.set(course.id, course));
        break;
      }
    }
    return { courses: [...matched.values()], createdCourses };
  },

  async importScheduleBatch(userId, items) {
    if (!this.dynamo) return this.local.write((state) => {
      const result = scheduleBatch.prepareBatch(userId, items, Object.values(state.courses), Object.values(state.documents));
      if (result.newCourse) state.courses[result.course.id] = result.course;
      result.records.forEach((record) => { state.documents[record.id] = record; });
      return result;
    }, { skipSave: (result) => !result.saved });
    // The guard makes concurrent imports retry a fresh, consistent duplicate
    // check, including when more than one Node process handles the same user.
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = "SCHEDULE#IMPORT";
      const guard = await this.dynamo.get(pk, sk, { consistent: true });
      const courses = await this.listCourses(userId);
      const documents = (await Promise.all(courses.map((course) => this.listDocuments(userId, course.id)))).flat();
      const result = scheduleBatch.prepareBatch(userId, items, courses, documents);
      if (!result.saved) return result;
      const writes = result.records.map((record) => ({ pk, sk: `COURSE#${record.courseId}#DOC#${record.id}`, type: "document", data: record, createOnly: true }));
      if (result.newCourse) writes.push({ pk, sk: `COURSE#${result.course.id}`, type: "course", data: result.course, createOnly: true });
      writes.push({ pk, sk, type: "scheduleImportGuard", data: { version: result.records[0].id }, ...(guard ? { expectedData: guard } : { createOnly: true }) });
      try { await this.dynamo.transactPut(writes); return result; }
      catch (error) {
        if (error.code !== "TransactionCanceledException" || attempt === 3) throw error;
      }
    }
  },

  async manageScheduleItems(userId, body) {
    const request = scheduleManagement.normalizeRequest(body);
    if (!this.dynamo) return this.local.write((state) => {
      const result = scheduleManagement.prepareChanges(userId, request, Object.values(state.courses), Object.values(state.documents));
      for (const { before, after } of result.changes) {
        if (after) state.documents[after.id] = after;
        else delete state.documents[before.id];
      }
      return { changed: result.changes.length, items: result.items };
    }, { skipSave: (result) => !result.changed });
    const courses = await this.listCourses(userId);
    const raw = await Promise.all(request.items.map(({ courseId, docId }) => this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}#DOC#${docId}`, { consistent: true })));
    const documents = await Promise.all(raw.filter(Boolean).map(async (doc) => doc.materialStored ? { ...doc, text: (await this.readMaterial(userId, doc.courseId, `DOC#${doc.id}`)).text } : doc));
    const result = scheduleManagement.prepareChanges(userId, request, courses, documents);
    if (result.changes.length) {
      const writes = result.changes.map(({ before, after }) => ({ pk: `USER#${userId}`, sk: `COURSE#${before.courseId}#DOC#${before.id}`, type: "document",
        ...(after ? { data: after } : { deleteOnly: true }), expectedData: raw.find((doc) => doc?.id === before.id && doc.courseId === before.courseId) }));
      try { await this.dynamo.transactPut(writes); }
      catch (error) {
        if (error.code === "TransactionCanceledException") throw Object.assign(new Error("安排刚刚发生变化，请刷新日程后重试。"), { statusCode: 409 });
        throw error;
      }
    }
    return { changed: result.changes.length, items: result.items };
  }
};
