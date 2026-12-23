"use strict";

const { now } = require("./records");

module.exports = {
  async listCourses(userId) {
    if (this.dynamo) return (await this.dynamo.query(`USER#${userId}`, "COURSE#")).filter((item) => !item.kind);
    return this.local.read((db) =>
      Object.values(db.courses)
        .filter((course) => course.userId === userId)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    );
  },

  async createCourse(course) {
    const record = { ...course, createdAt: now(), updatedAt: now() };
    if (this.dynamo) return this.dynamo.put(`USER#${record.userId}`, `COURSE#${record.id}`, "course", record);
    return this.local.write((db) => {
      db.courses[record.id] = record;
      return record;
    });
  },

  async getCourse(userId, courseId) {
    if (this.dynamo) return this.dynamo.get(`USER#${userId}`, `COURSE#${courseId}`);
    return this.local.read((db) => {
      const course = db.courses[courseId];
      return course?.userId === userId ? course : null;
    });
  },

  async setCourseArchived(userId, courseId, archived) {
    const update = (course) => {
      if (!course || course.userId !== userId) return null;
      if (Boolean(course.archivedAt) === archived) return course;
      return { ...course, archivedAt: archived ? now() : null, updatedAt: now() };
    };
    if (!this.dynamo) return this.local.write((state) => {
      const course = update(state.courses[courseId]);
      if (course) state.courses[courseId] = course;
      return course;
    });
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

  async deleteCourse(userId, courseId) {
    await this.deleteMaterials(userId, courseId);
    if (this.dynamo) {
      const items = await this.dynamo.query(`USER#${userId}`, `COURSE#${courseId}`);
      await Promise.all([
        this.dynamo.delete(`USER#${userId}`, `COURSE#${courseId}`),
        ...items.map((item) => {
          if (item.id === courseId) return null;
          const sk = item.kind === "courseNotes" ? item.sk : item.kind === "gradePlan" ? `COURSE#${courseId}#GRADES` : item.kind === "learningState" ? `COURSE#${courseId}#LEARNING` : item.kind === "learningQuiz" ? `COURSE#${courseId}#QUIZ#${item.id}` : item.kind === "message" ? `COURSE#${courseId}#MSG#${item.createdAt}#${item.id}` : item.kind === "conversation" ? `COURSE#${courseId}#CONV#${item.id}` : item.kind === "studyJob" ? `COURSE#${courseId}#STUDYJOB#${item.id}` : `COURSE#${courseId}#DOC#${item.id}`;
          if (item.kind === "studyJob") return Promise.all([this.dynamo.delete(`USER#${userId}`, sk), this.dynamo.delete("STUDY_QUEUE", `JOB#${item.id}`)]);
          return this.dynamo.delete(`USER#${userId}`, sk);
        }).filter(Boolean)
      ]);
      return;
    }
    return this.local.write((db) => {
      delete db.courses[courseId];
      for (const collection of [db.learningStates, db.learningQuizzes, db.gradePlans, db.courseNotes]) for (const [key, item] of Object.entries(collection || {})) {
        if (item.userId === userId && item.courseId === courseId) delete collection[key];
      }
      for (const [id, job] of Object.entries(db.studyJobs || {})) if (job.userId === userId && job.courseId === courseId) delete db.studyJobs[id];
      for (const [key, conversation] of Object.entries(db.conversations || {})) {
        if (conversation.userId === userId && conversation.courseId === courseId) delete db.conversations[key];
      }
      Object.keys(db.documents).forEach((id) => {
        if (db.documents[id].courseId === courseId && db.documents[id].userId === userId) delete db.documents[id];
      });
      Object.keys(db.messages).forEach((id) => {
        if (db.messages[id].courseId === courseId && db.messages[id].userId === userId) delete db.messages[id];
      });
    });
  }
};
