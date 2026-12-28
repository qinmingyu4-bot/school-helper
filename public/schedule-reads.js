(function (scope) {
  "use strict";

  function start(state, api) {
    return { userId: state.user?.id, revision: state.dailyWriteRevision, at: Date.now(),
      read: api("/api/schedule/items") };
  }

  function current(state, request) {
    return request && request.userId === state.user?.id && request.revision === state.dailyWriteRevision;
  }

  function afterWrite(state, path, body) {
    const endpoint = path.split("?")[0];
    const calendar = /^\/api\/schedule\/(manage|import)$/.test(endpoint);
    const mailbox = /^\/api\/mailbox\/drafts\/[^/]+\/resolve$/.test(endpoint);
    const review = /^\/api\/courses\/[^/]+\/learning-loop\/(plan|submit)$/.test(endpoint);
    const manual = body?.type === "Schedule" && /^\/api\/courses\/[^/]+\/documents$/.test(endpoint);
    if (!calendar && !mailbox && !review && !manual) return;
    state.dailyWriteRevision = (state.dailyWriteRevision || 0) + 1;
    state.studyScheduleRead = state.menuSchedule = null;
  }

  // A menu preview may be consumed once. Between Study chats, share only
  // the outstanding request. Each page checks its own lifetime after await.
  async function load(state, api, floating, { refreshCourses = true, isCurrent = () => true, preview, study }) {
    const candidate = preview || (study && state.studyScheduleRead);
    const reusable = current(state, candidate) && Date.now() - candidate.at < 10000;
    const request = reusable ? candidate : start(state, api);
    if (study) state.studyScheduleRead = request;
    try {
      const data = await request.read;
      if (!current(state, request) || !isCurrent()) return;
      if (refreshCourses) state.courses = data.courses || [];
      state.scheduleItems = (data.items || []).map(floating);
    } finally {
      if (study && state.studyScheduleRead === request) state.studyScheduleRead = null;
    }
  }

  const reads = { start, load, afterWrite };
  if (typeof module === "object" && module.exports) module.exports = reads;
  else scope.StudyBridgeScheduleReads = reads;
})(typeof globalThis !== "undefined" ? globalThis : this);
