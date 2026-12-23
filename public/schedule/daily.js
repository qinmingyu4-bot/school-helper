"use strict";

window.StudyBridgeModules.scheduleDaily = function ({
  $, api, dailyChecklist, features, loadPage, mobileNavigation, root, runtime, state, studyReplyKey, ui
}) {
  const newDailyOptions = (courseId = "") => ({ filter: "all", completedOpen: false, pastOpen: false, courseId, notice: "", undo: null });
  let scheduleDailyOptions = newDailyOptions();
  let studyDaily = null;
  const dailyWrites = new Set();

  function syncDailyEntries(scope = root) {
    if (!state.user || state.mode !== "student") return;
    const pending = dailyChecklist.hasPendingDeadline(state.scheduleItems);
    for (const entry of scope.querySelectorAll(".daily-entry")) {
      entry.toggleAttribute("data-pending-ddl", pending);
      if (entry.dataset.action === "daily-study-open") entry.setAttribute("aria-expanded", String(Boolean(currentStudyDaily())));
      if (pending) entry.setAttribute("aria-label", ui.getLanguage() === "en" ? "Today's checklist, unfinished deadlines" : "今日清单，有未完成的 DDL");
      else entry.removeAttribute("aria-label");
    }
  }

  // A direct visit to another workspace may never mount Study or Calendar.
  // Share their last successful read and never delay or repaint the current editor.
  let dailyPreviewRequest = null;
  function refreshDailyPreview() {
    if (!state.user || state.mode !== "student" || dailyWrites.has(state.user.id)
      || Date.now() - (state.scheduleLoadedAt || 0) < 30000) return;
    const generation = runtime.pageLoadGeneration;
    if (dailyPreviewRequest === generation) return;
    dailyPreviewRequest = generation;
    const userId = state.user.id;
    const current = () => generation === runtime.pageLoadGeneration && state.user?.id === userId && !dailyWrites.has(userId);
    void features.scheduleUpcoming.loadScheduleItems(false, false, current).then(() => {
      if (current()) features.studyMaterials.updateStudySchedule();
    }).catch(() => { /* Keep the last successful data. The panel also offers manual refresh. */ })
      .finally(() => { if (dailyPreviewRequest === generation) dailyPreviewRequest = null; });
  }

  function dailyCourses() {
    return state.courses.length ? state.courses : state.scheduleCourses || [];
  }

  function dailyPanelKey() {
    return JSON.stringify([state.user?.id, state.page, state.page === "study" ? studyReplyKey() : ""]);
  }

  function dailyTrigger() {
    return [...root.querySelectorAll('[data-action="daily-study-open"]')].find(button => button.getClientRects().length);
  }

  function currentStudyDaily() {
    return studyDaily && state.user && state.mode === "student" && studyDaily.key === dailyPanelKey()
      ? studyDaily : null;
  }

  function syncStudyDaily() {
    if (!studyDaily) return;
    if (!currentStudyDaily()) {
      studyDaily.panel.remove();
      studyDaily = null;
      return;
    }
    const { panel } = studyDaily;
    const workspace = root.querySelector(".study-workspace") || root;
    if (panel.parentNode !== workspace) workspace.append(panel);
    syncDailyEntries();
  }

  function showStudyDaily() {
    const session = currentStudyDaily();
    if (!session) return;
    const { panel, timeline, options } = session;
    const scroll = panel.scrollTop;
    panel.classList.toggle("is-timeline", timeline);
    panel.innerHTML = dailyChecklist.panelHeader(timeline) + dailyChecklist.render(state.scheduleItems, dailyCourses(), { ...options, compact: !timeline });
    panel.scrollTop = scroll;
    syncStudyDaily();
  }

  function handleStudyDaily(action, courseId) {
    const session = currentStudyDaily();
    if (action === "daily-study-open") {
      if (!state.user || state.mode !== "student" || state.page === "schedule") return;
      if (session) { handleStudyDaily("daily-study-close"); return; }
      const panel = document.createElement("dialog");
      panel.className = "daily-study-panel";
      panel.setAttribute("aria-labelledby", "dailyStudyTitle");
      panel.open = true;
      studyDaily = { key: dailyPanelKey(), panel, timeline: false, options: newDailyOptions(courseId) };
      showStudyDaily();
      refreshDailyPreview();
      panel.querySelector("h2")?.focus({ preventScroll: true });
      return;
    }
    if (!session) return;
    if (action === "daily-study-close") {
      session.panel.remove();
      studyDaily = null;
      syncDailyEntries();
      dailyTrigger()?.focus({ preventScroll: true });
      return;
    }
    if (action === "daily-study-full" || action === "daily-study-side") {
      session.timeline = action === "daily-study-full";
      if (session.timeline) session.options.filter = "all";
      session.panel.scrollTop = 0;
      showStudyDaily();
      session.panel.querySelector(session.timeline ? "h2" : '[data-action="daily-study-full"]')?.focus({ preventScroll: true });
    }
  }

  function refreshStudyDailyIfIdle() {
    const session = currentStudyDaily();
    if (session && !dailyWrites.has(state.user.id) && !session.panel.querySelector(".daily-add details[open], .daily-item-actions[open], input:focus, select:focus")) showStudyDaily();
  }

  async function handleDailyAction(button) {
    const { action } = button.dataset;
    if (action.startsWith("daily-study-")) { handleStudyDaily(action, button.dataset.course); return; }
    if (action === "daily-open") {
      if (button.closest(".side-head") && mobileNavigation.enter("schedule") === null) return;
      scheduleDailyOptions = newDailyOptions(button.dataset.course);
      await loadPage("schedule", { scheduleView: "today" });
      if (state.page === "schedule" && state.dailyView === "today") $("dailyTimelineTitle")?.focus({ preventScroll: true });
      return;
    }
    if (action === "daily-back") {
      state.dailyView = "calendar";
      features.coreRender.render();
      [...root.querySelectorAll(".workspace .daily-entry")].find(entry => entry.getClientRects().length)?.focus();
      return;
    }
    const study = currentStudyDaily();
    const userId = state.user?.id, generation = runtime.pageLoadGeneration;
    const isCurrent = () => state.user?.id === userId && generation === runtime.pageLoadGeneration
      && (study ? currentStudyDaily() === study : state.page === "schedule" && state.dailyView === "today");
    if (!userId || !isCurrent()) return;
    const options = study ? study.options : scheduleDailyOptions;
    const paint = study ? showStudyDaily : features.coreRender.render;
    if (action === "daily-filter") {
      if (!["all", "tasks", "events"].includes(button.dataset.filter)) return;
      options.filter = button.dataset.filter;
      paint();
      root.querySelector('.daily-filters [aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    if (dailyWrites.has(userId)) return;
    dailyWrites.add(userId);
    state.dailyWriteRevision++;
    try {
      await dailyChecklist.handle(button, { state, courses: dailyCourses(), api, reload: (current) => features.scheduleUpcoming.loadScheduleItems(false, false, current), isCurrent: () => state.user?.id === userId,
        renderPage: ({ item } = {}) => {
          syncDailyEntries();
          if (!isCurrent()) {
            if (currentStudyDaily()) { features.studyMaterials.updateStudySchedule(); showStudyDaily(); }
            else if (state.page === "schedule" && state.dailyView === "today") features.coreRender.render();
            return;
          }
          options.notice = "";
          options.undo = null;
          if (item && (action === "daily-toggle" || action === "daily-progress")) {
            const saved = state.scheduleItems.find(row => row.docId === item.docId && row.courseId === item.courseId);
            if (saved?.completedAt && !item.completedAt) {
              options.completedOpen = true;
              options.undo = saved;
              options.notice = ui.getLanguage() === "en" ? "Moved to Completed." : "已移到底部的「已完成」。";
            } else if (saved && item.completedAt && !saved.completedAt) {
              if (options.filter === "events") options.filter = "all";
              options.notice = ui.getLanguage() === "en" ? "Moved back to your tasks." : "已移回待办。";
            }
          }
          if (study) features.studyMaterials.updateStudySchedule();
          paint();
          const board = $("dailyChecklist");
          const controls = board?.querySelectorAll('button[data-action="daily-toggle"]') || [];
          const itemControl = item && [...controls].find(control => control.dataset.doc === item.docId && control.dataset.course === item.courseId);
          const focus = options.notice ? board?.querySelector(".daily-notice button") || board?.querySelector('.daily-notice [role="status"]')
            : itemControl || board?.querySelector('[data-action="daily-refresh"]');
          focus?.focus({ preventScroll: true });
        }
      });
    } catch (error) {
      if (!isCurrent()) return;
      const notice = $("dailyChecklist")?.querySelector(".daily-notice");
      if (notice) {
        notice.hidden = false;
        notice.querySelector('[role="status"]').textContent = error.message;
      }
    } finally {
      dailyWrites.delete(userId);
    }
  }

  return {
    get scheduleDailyOptions() { return scheduleDailyOptions; }, set scheduleDailyOptions(value) { scheduleDailyOptions = value; },
    get studyDaily() { return studyDaily; }, set studyDaily(value) { studyDaily = value; }, dailyWrites,
    syncDailyEntries, refreshDailyPreview, currentStudyDaily, syncStudyDaily, showStudyDaily, handleStudyDaily,
    refreshStudyDailyIfIdle, handleDailyAction
  };
};
