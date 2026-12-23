"use strict";

const scheduleImport = require("../../public/schedule-import");

module.exports = function createSchedule({ db }) {
  const scheduleCourseName = "Schedule & Deadlines";
  const scheduleItemPrefix = "[SCHEDULE_ITEM]";

  function parseScheduleDocument(doc, course = {}) {
    if (!String(doc.title || "").startsWith(scheduleItemPrefix) && String(doc.type || "") !== "Schedule") return null;
    try {
      const data = JSON.parse(doc.text || "{}");
      if (!data.title || !data.startsAt) return null;
      return {
        id: doc.id,
        docId: doc.id,
        courseId: course.id,
        learningTopicId: data.learningTopicId || "",
        title: String(data.title || "").slice(0, 160),
        kind: String(data.kind || "deadline").slice(0, 40),
        course: String(data.course || (course.name === scheduleCourseName ? "" : course.name) || "").slice(0, 100),
        startsAt: data.startsAt,
        endsAt: data.endsAt || "",
        timeZone: data.timeZone || "",
        location: String(data.location || "").slice(0, 160),
        notes: String(data.notes || "").slice(0, 600),
        plannedDate: data.plannedDate || "", checklist: Boolean(data.checklist), untimed: Boolean(data.untimed),
        goalTarget: data.goalTarget || 0, goalProgress: data.goalProgress || 0,
        completedAt: data.completedAt || ""
      };
    } catch {
      return null;
    }
  }

  async function listUserScheduleItems(userId, { includeCompleted = false } = {}) {
    const courses = await db.listCourses(userId);
    const perCourse = await Promise.all(
      courses.map(async (course) => ({
        course,
        documents: await db.listDocuments(userId, course.id)
      }))
    );
    return perCourse
      .flatMap(({ course, documents }) => documents.map((doc) => parseScheduleDocument(doc, course)).filter(Boolean))
      .filter((item) => includeCompleted || !scheduleImport.completion(item).completedAt)
      .sort((a, b) => scheduleImport.instant(a) - scheduleImport.instant(b));
  }

  function formatScheduleContext(scheduleItems = []) {
    const upcoming = scheduleItems.filter((item) => Number.isFinite(new Date(item.startsAt).getTime())).slice(0, 20);
    if (!upcoming.length) {
      return "No unfinished schedule/deadline items are saved for this student.";
    }
    return upcoming
      .map((item, index) => {
        const bits = [
          `${index + 1}. ${item.title}`,
          `course=${item.course || "unknown"}`,
          `kind=${item.kind || "deadline"}`,
          item.untimed ? "untimed personal learning goal" : `due=${scheduleImport.wallTime(item.startsAt, item.timeZone)}`
        ];
        if (item.plannedDate) bits.push(`plannedFor=${item.plannedDate}`);
        if (item.goalTarget) bits.push(`progress=${item.goalProgress}/${item.goalTarget}`);
        if (item.location) bits.push(`location=${item.location}`);
        if (item.notes) bits.push(`notes=${item.notes}`);
        return bits.join(" | ");
      })
      .join("\n");
  }

  return { formatScheduleContext, listUserScheduleItems, scheduleCourseName };
};
