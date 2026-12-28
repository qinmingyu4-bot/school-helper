"use strict";

window.StudyBridgeModules.scheduleCalendar = function ({
  SCHEDULE_COURSE, api, scheduleImport, scheduleReads, state
}) {
  async function loadScheduleItems(options = {}) {
    return scheduleReads.load(state, api, scheduleImport.floating, options);
  }

  async function ensureScheduleCourse() {
    if (!state.courses.length) {
      const coursesData = await api("/api/courses");
      state.courses = coursesData.courses || [];
    }
    let course = state.courses.find((item) => item.name === SCHEDULE_COURSE);
    if (!course) {
      const data = await api("/api/courses", { method: "POST", body: { name: SCHEDULE_COURSE, term: "StudyBridge planner" } });
      course = data.course;
      state.courses.unshift(course);
    }
    return course;
  }

  return {
    ensureScheduleCourse, loadScheduleItems
  };
};
