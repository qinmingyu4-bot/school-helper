"use strict";

window.StudyBridgeModules.scheduleItems = function ({
  SCHEDULE_COURSE, SCHEDULE_PREFIX, scheduleImport, state
}) {
  function nextDue() {
    return upcomingScheduleItems()[0] || null;
  }

  function upcomingScheduleItems() {
    const now = Date.now();
    return (state.scheduleItems || [])
      .filter((item) => !item.untimed && !scheduleImport.completion(item, now).completedAt && item.startsAt && new Date(item.startsAt).getTime() >= now)
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  }

  function parseScheduleDoc(doc, course) {
    if (!doc || !(String(doc.title || "").startsWith(SCHEDULE_PREFIX) || String(doc.type || "").toLowerCase() === "schedule")) return null;
    let data = {};
    try { data = JSON.parse(doc.text || "{}"); } catch { data = {}; }
    return {
      docId: doc.id,
      courseId: course.id,
      title: data.title || String(doc.title || "").replace(SCHEDULE_PREFIX, "").trim() || "Schedule item",
      kind: data.kind || "DDL",
      course: data.course || (course.name === SCHEDULE_COURSE ? "" : course.name),
      startsAt: scheduleImport.wallTime(data.startsAt || doc.createdAt, data.timeZone),
      endsAt: scheduleImport.wallTime(data.endsAt, data.timeZone),
      timeZone: data.timeZone || "",
      recurrence: data.recurrence,
      location: data.location || "",
      notes: data.notes || "",
      completedAt: data.completedAt || ""
    };
  }

  return {
    nextDue, upcomingScheduleItems
  };
};
