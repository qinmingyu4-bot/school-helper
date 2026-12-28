"use strict";

window.StudyBridgeModules.coreActivity = function ({
  $, api, canAccessAdminConsole, classmateNotifications, dailyChecklist, features, handleAction, root,
  runtime, scheduleCalendarView, state, userActivity
}) {
  async function reportUserActivity() {
    const userId = state.user?.id;
    if (!userId) return;
    if (runtime.activityReport.userId !== userId) runtime.activityReport = { userId, time: 0, pending: false };
    const report = runtime.activityReport;
    if (report.pending || !userActivity.shouldReport({ visible: !document.hidden, lastInteractionAt: runtime.lastInteractionAt, lastReportedAt: report.time })) return;
    report.pending = true;
    report.time = Date.now();
    try {
      const generation = runtime.membershipGeneration;
      const result = await api("/api/me/activity", { method: "POST",
        headers: { "x-studybridge-context": state.mode === "admin" ? "admin" : "student" } });
      if (state.user?.id === userId && result.userId === userId && generation === runtime.membershipGeneration) {
        const roleChanged = result.role && result.role !== state.user.role;
        if (roleChanged) state.user = { ...state.user, role: result.role };
        features.adminMembership.applyMembership(result.membershipTier);
        if (roleChanged) {
          if (state.mode === "admin" && !canAccessAdminConsole()) { state.mode = "student"; state.page = "study"; }
          features.coreRender.render();
        }
      }
      report.time = Date.now();
    } catch { /* Presence failures must not interrupt studying. */ }
    finally { report.pending = false; }
  }

  function updateAdminActivityLabels() {
    const users = new Map((state.admin?.users || []).map((user) => [user.id, user]));
    root.querySelectorAll("[data-last-seen-user]").forEach((element) => {
      const value = users.get(element.dataset.lastSeenUser)?.lastSeenAt;
      element.textContent = userActivity.relativeTime(value);
      if (value) {
        element.dateTime = value;
        element.title = new Date(value).toLocaleString();
      }
    });
  }

  for (const event of ["pointerdown", "keydown", "scroll"]) {
    document.addEventListener(event, () => { runtime.lastInteractionAt = Date.now(); void reportUserActivity(); }, { passive: true, capture: true });
  }
  setInterval(() => void reportUserActivity(), 15000);
  document.addEventListener("visibilitychange", features.adminReleases.syncVisibleReleaseQueue);
  window.addEventListener("focus", features.adminReleases.syncVisibleReleaseQueue);
  setInterval(features.adminReleases.syncVisibleReleaseQueue, 30000);

  setInterval(() => {
    if (!document.hidden && !state.busy && state.adminSection === "users") void features.adminDashboard.refreshAdminMembership();
  }, 60000);

  document.addEventListener("visibilitychange", async () => {
    const checklist = root.querySelector("#dailyChecklist");
    if (document.hidden || !state.user || state.busy) return;
    if (!checklist) { features.scheduleDaily.refreshDailyPreview(); return; }
    const generation = runtime.pageLoadGeneration, userId = state.user.id, study = features.scheduleDaily.currentStudyDaily();
    const isCurrent = () => generation === runtime.pageLoadGeneration && state.user?.id === userId && !features.scheduleDaily.dailyWrites.has(userId)
      && (study ? features.scheduleDaily.currentStudyDaily() === study : state.page === "schedule" && state.dailyView === "today");
    if (!isCurrent()) return;
    try {
      await features.scheduleCalendar.loadScheduleItems({ refreshCourses: !study, isCurrent });
      if (isCurrent() && checklist === $("dailyChecklist") && !checklist.querySelector(".daily-add details[open], .daily-item-actions[open], input:focus, select:focus")) {
        if (study) features.studyMaterials.updateStudySchedule(); else features.coreRender.render();
      }
    } catch { /* Keep visible data; explicit refresh reports errors. */ }
  });
  setInterval(() => {
    const checklist = root.querySelector("#dailyChecklist");
    if (checklist && !state.busy && !checklist.querySelector("details[open], :focus-within")) {
      const { today } = dailyChecklist.model([]);
      if (checklist.dataset.day !== today) {
        if (features.scheduleDaily.currentStudyDaily()) features.scheduleDaily.showStudyDaily(); else features.coreRender.render();
      }
    }
    updateAdminActivityLabels();
    if (state.page === "schedule" && $("scheduleCalendarView")) {
      const model = features.scheduleQuick.scheduleMonthModel();
      const signature = features.scheduleReview.scheduleClockSignature(model);
      if (signature !== state.scheduleClockSignature) {
        state.scheduleClockSignature = signature;
        const parts = scheduleCalendarView.renderParts(model, { agendaView: state.scheduleAgendaView, agendaTypes: state.scheduleAgendaTypes, countdown: features.coreText.dueText });
        $("scheduleCalendarView").innerHTML = parts.calendar;
        if ($("scheduleAgendaView")) $("scheduleAgendaView").innerHTML = parts.agenda;
      }
    }
    const firstTimer = root.querySelector(".study-upcoming-summary [data-countdown]");
    if (firstTimer && new Date(firstTimer.dataset.countdown).getTime() <= Date.now()) {
      $("studyUpcoming").outerHTML = features.scheduleUpcoming.upcomingBanner();
    }
    root.querySelectorAll("[data-countdown]").forEach((element) => {
      element.textContent = features.coreText.dueText(element.dataset.countdown);
    });
  }, 15000);

  document.addEventListener("submit", async (event) => {
    if (!event.target.matches(".dm-compose")) return;
    event.preventDefault();
    await handleAction(event.target.querySelector("button[type='submit']"));
  });

  document.addEventListener("visibilitychange", () => {
    classmateNotifications.reconcileToast();
    if (!document.hidden) {
      void classmateNotifications.refresh();
      runtime.lastInteractionAt = Date.now();
      void reportUserActivity();
      void features.classmatesLive.syncClassmatesLive();
    }
  });
  window.addEventListener("online", () => { void classmateNotifications.refresh(); void features.classmatesLive.syncClassmatesLive(); });
  window.addEventListener("pagehide", () => { classmateNotifications.stop(); features.classmatesLive.stopClassmatesLive(); features.scheduleQuick.cancelScheduleVoice(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) features.scheduleQuick.cancelScheduleVoice(); });
  window.addEventListener("pageshow", features.classmatesLive.startClassmatesLive);

  return {
    reportUserActivity, updateAdminActivityLabels
  };
};
