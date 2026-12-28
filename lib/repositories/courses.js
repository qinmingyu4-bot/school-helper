"use strict";

const courseReads = require("../course-reads");
const { now } = require("./records");

module.exports = {
  async listCourses(userId) {
    // Legacy Dynamo directories can omit the redundant owner in a user partition.
    if (this.dynamo) return (await this.dynamo.query(`USER#${userId}`, "COURSE#"))
      .filter(item => !item.kind && (item.userId == null || item.userId === userId));
    return this.local.read(state => courseReads.localCourses(state, userId));
  },

  async createCourse(course) {
    const record = { ...course, createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `COURSE#${record.id}`, "course", record);
    return this.local.write((db) => {
      if (Object.hasOwn(db.courses, record.id)) throw Object.assign(new Error("Course already exists."), { statusCode: 409 });
      db.courses[record.id] = record;
      return record;
    }, { batch: true, tables: ["courses"] });
  },

  async getCourse(userId, courseId) {
    const course = this.dynamo ? await this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}`)
      : await this.local.read(db => db.courses[courseId]);
    return course?.id === courseId && (course.userId === userId || (this.dynamo && course.userId == null)) ? course : null;
  },

  async setCourseArchived(userId, courseId, archived) {
    const update = (course) => {
      if (!course || course.userId !== userId) return null;
      if (Boolean(course.archivedAt) === archived) return course;
      return { ...course, archivedAt: archived ? now() : null, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((state) => {
      const before = state.courses[courseId];
      const course = before?.id === courseId ? update(before) : null;
      const changed = Boolean(course && before !== course);
      if (changed) state.courses[courseId] = course;
      return { course, changed };
    }, { batch: true, tables: ["courses"], skipSave: result => !result.changed }).then(result => result.course);
    for (let attempt = 0; attempt < 4; attempt++) {
      const pk = `USER#${userId}`, sk = `COURSE#${courseId}`;
      const before = await this.dynamo.get(pk, sk, { consistent: true });
      const after = update(before);
      if (!after || after === before) return after;
      try {
        await this.dynamo.transactPut([{ pk, sk, type: "course", data: after, expectedData: before }]);
        return after;
      } catch (error) {
        if (error.code !== "TransactionCanceledException") throw error;
      }
    }
    throw Object.assign(new Error("课程状态刚刚发生变化，请刷新后重试。"), { statusCode: 409 });
  },
};
