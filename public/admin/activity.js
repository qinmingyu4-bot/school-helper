"use strict";

window.StudyBridgeModules.adminActivity = function ({
  $, adminMembershipPending, api, appearanceController, canManageInvites, dailyChecklist, features, isAdmin,
  root, runtime, scheduleCalendarView, state, studyThinking, ui, userActivity
}) {
  function applyMembership(tier) {
    if (!state.user || !["standard", "plus", "pro"].includes(tier)) return;
    if (state.user.membershipTier !== tier) {
      state.user = { ...state.user, membershipTier: tier };
      runtime.membershipGeneration++;
      const select = $("studyThinkingEffort");
      if (select) {
        const advancedThinking = features.studyComposer.canUseAdvancedThinking();
        for (const option of select.options) option.disabled = Boolean(studyThinking.levels[option.value]?.plusOnly && !advancedThinking);
        select.value = features.studyComposer.studyThinkingEffort();
      }
    }
    root.querySelectorAll("[data-current-membership]").forEach((badge) => { badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier); });
    appearanceController.refreshMembership(tier);
  }

  function updateAdminMembershipLabels() {
    const users = state.admin?.users || [], byId = new Map(users.map(user => [user.id, user]));
    const count = root.querySelector("[data-membership-count]");
    if (count) count.textContent = features.adminDashboard.adminMembershipCount(users);
    root.querySelectorAll("[data-membership-user-row]").forEach((row) => {
      const user = byId.get(row.dataset.membershipUserRow); if (!user) return;
      const tier = user.membershipTier, badge = row.querySelector(".membership-badge"), button = row.querySelector('[data-action="set-user-membership"]');
      badge.dataset.membership = tier; badge.textContent = ui.membershipLabel(tier);
      row.querySelector("[data-account-role]").textContent = features.adminDashboard.adminRoleLabel(user.role);
      if (!button) return;
      const select = row.querySelector("[data-user-level]"), current = features.adminDashboard.managedLevel(user);
      if (select.dataset.current !== current) {
        select.dataset.current = current;
        select.value = current;
      }
      select.disabled = adminMembershipPending.has(user.id);
      button.disabled = select.disabled || select.value === current;
    });
  }

  function mergeAdminMembership(overview) {
    const fresh = new Map(overview.users.map(user => [user.id, user]));
    for (const user of state.admin?.users || []) {
      const value = fresh.get(user.id); if (!value) continue;
      user.lastSeenAt = value.lastSeenAt; user.membershipTier = value.membershipTier; user.role = value.role;
    }
    state.admin.membershipCsrfToken = overview.membershipCsrfToken;
    updateAdminActivityLabels(); updateAdminMembershipLabels();
  }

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
        applyMembership(result.membershipTier);
        if (result.role && result.role !== state.user.role) {
          state.user = { ...state.user, role: result.role };
          if (state.mode === "admin" && !canManageInvites()) { state.mode = "student"; state.page = "study"; }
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

  let adminActivityRefreshing = false;
  setInterval(async () => {
    if (document.hidden || !isAdmin() || state.page !== "admin" || adminActivityRefreshing) return;
    const userId = state.user.id;
    adminActivityRefreshing = true;
    try {
      const overview = await api("/api/admin/overview");
      if (state.user?.id === userId && state.page === "admin") {
        mergeAdminMembership(overview);
      }
    } catch { /* Retain the last successful status during connection failures. */ }
    finally { adminActivityRefreshing = false; }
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
      await features.scheduleUpcoming.loadScheduleItems(!study, false, isCurrent);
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

  return {
    applyMembership, updateAdminMembershipLabels, mergeAdminMembership, reportUserActivity
  };
};
