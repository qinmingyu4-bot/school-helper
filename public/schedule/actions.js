"use strict";

window.StudyBridgeModules.scheduleActions = function ({
  $, SCHEDULE_PREFIX, api, features, loadPage, onAction, root, runtime, scheduleCalendarView, scheduleImport,
  scheduleManagement, scheduleManagementUi, scheduleVoiceRecorder, setToast, state, ui
}) {
  onAction("daily-*", async (button) => {
    await features.scheduleDaily.handleDailyAction(button); return;
  });

  onAction("schedule-day", async (button) => {
    if (!scheduleImport.validDate(button.dataset.date)) return;
    state.scheduleSelectedDate = button.dataset.date;
    state.scheduleMonth = button.dataset.date.slice(0, 7);
    const model = features.scheduleQuick.scheduleMonthModel();
    root.querySelector(".planner-month-layout").outerHTML = scheduleCalendarView.renderMonth(model, features.coreText.dueText);
    if (!state.scheduleManualDraft.date) $("scheduleDate").value = model.selectedDate;
    if (button.classList.contains("planner-day")) {
      root.querySelector('.planner-day[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    return;
  });

  onAction(["schedule-month", "schedule-today", "schedule-agenda", "schedule-type"], async (button, action) => {
    const model = features.scheduleQuick.scheduleMonthModel();
    if (action === "schedule-month") {
      state.scheduleMonth = scheduleCalendarView.shiftMonth(model.month, Number(button.dataset.offset));
      state.scheduleSelectedDate = state.scheduleMonth === model.today.slice(0, 7) ? model.today : `${state.scheduleMonth}-01`;
    }
    if (action === "schedule-today") { state.scheduleSelectedDate = model.today; state.scheduleMonth = model.today.slice(0, 7); }
    if (action === "schedule-agenda" && ["upcoming", "all", "completed"].includes(button.dataset.view)) state.scheduleAgendaView = button.dataset.view;
    if (action === "schedule-type") state.scheduleAgendaTypes = scheduleCalendarView.toggleType(state.scheduleAgendaTypes, button.dataset.type);
    features.coreRender.render();
    if (action === "schedule-type") root.querySelector(`.planner-type-filters [data-type="${button.dataset.type}"]`)?.focus({ preventScroll: true });
    if (action === "schedule-agenda") root.querySelector(`.planner-tabs [data-view="${state.scheduleAgendaView}"]`)?.focus({ preventScroll: true });
    if (action === "schedule-month") root.querySelector(`.planner-month-nav [data-offset="${button.dataset.offset}"]`)?.focus({ preventScroll: true });
    if (action === "schedule-today") root.querySelector('[data-action="schedule-today"]')?.focus({ preventScroll: true });
    return;
  });

  onAction("schedule-new", async (button) => {
    if (!scheduleImport.validDate(button.dataset.date)) return;
    state.scheduleManualDraft.date = button.dataset.date;
    state.scheduleManualOpen = true;
    features.coreRender.render();
    $("scheduleManual")?.scrollIntoView({ block: "center" });
    $("scheduleQuickText")?.focus({ preventScroll: true });
    return;
  });

  onAction("add-schedule", async (button) => {
    if (button.disabled || state.scheduleSaving) return;
    const day = $("scheduleDate")?.value || "";
    const startsAt = `${day}T${$("scheduleClock")?.value || ""}`;
    const endClock = $("scheduleEndClock")?.value || "";
    const title = $("scheduleTitle")?.value.trim() || "";
    // Capture the visible form before any validation or asynchronous save so
    // failures can restore it even when a field did not emit an input event.
    state.scheduleManualDraft = {
      title: $("scheduleTitle")?.value || "", kind: $("scheduleKind")?.value || "EVENT", date: day,
      time: $("scheduleClock")?.value || "", endTime: endClock,
      course: $("scheduleCourse")?.value || "", location: $("scheduleLocation")?.value || "", notes: $("scheduleNotes")?.value || ""
    };
    if (!title || !scheduleImport.validTime(startsAt)) throw new Error(ui.text("请填写标题和有效日期、时间。"));
    if (endClock && (!scheduleImport.validClock(endClock) || endClock <= startsAt.slice(11))) throw new Error(ui.text("结束时间应晚于开始时间；跨天安排请分天添加。"));
    features.scheduleQuick.cancelScheduleVoice();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const payload = { title, kind: scheduleImport.kind($("scheduleKind")?.value) || "EVENT", course: $("scheduleCourse")?.value || "", startsAt,
      endsAt: endClock ? `${day}T${endClock}` : "", timeZone, location: $("scheduleLocation")?.value || "", notes: $("scheduleNotes")?.value || "", completedAt: "" };
    button.disabled = true;
    state.scheduleSaving = true;
    try {
    const course = await features.scheduleUpcoming.ensureScheduleCourse();
    await api(`/api/courses/${course.id}/documents`, { method: "POST", body: { title: `${SCHEDULE_PREFIX} ${payload.title}`, type: "Schedule", text: JSON.stringify(payload) } });
    state.scheduleManualDraft = {};
    state.scheduleManualOpen = false;
    state.scheduleSelectedDate = day;
    state.scheduleMonth = day.slice(0, 7);
    state.scheduleSaving = false;
    setToast(ui.text("安排已保存，已同步到月历和完整日程。"));
    if (state.page === "schedule") features.coreRender.render();
    try {
      await features.scheduleUpcoming.loadScheduleItems();
    } catch {
      setToast(ui.text("安排已保存，日历刷新暂未完成，请稍后刷新页面；无需重复添加。"));
    }
    if (state.page === "schedule") features.coreRender.render();
    } finally { state.scheduleSaving = false; button.disabled = false; }
    return;
  });

  onAction("schedule-voice", async (button) => {
    if (scheduleVoiceRecorder.phase !== "idle") { scheduleVoiceRecorder.stop(); return; }
    if (state.scheduleImportBusy || state.scheduleDrafts.length || state.scheduleVoicePending) return;
    await scheduleVoiceRecorder.start();
    return;
  });

  onAction("schedule-voice-retry", async (button) => {
    await features.scheduleQuick.transcribeScheduleVoice(state.scheduleVoiceFile); return;
  });

  onAction("cancel-schedule-parse", async (button) => {
    runtime.scheduleQuickRequest?.abort(); return;
  });

  onAction("choose-schedule-time", async (button) => {
    if (state.scheduleImportBusy) return;
    const section = button.closest("[data-draft]");
    const item = state.scheduleDrafts[Number(section?.dataset.draft)];
    if (!item?.timeAmbiguity?.options.includes(button.dataset.time)) return;
    Object.assign(item, scheduleImport.withDatePart(item, "time", button.dataset.time));
    state.scheduleReviewError = "";
    section.querySelector('[data-draft-field="time"]').value = button.dataset.time;
    features.scheduleReview.refreshScheduleDraftSummary(section, item);
    return;
  });

  onAction("parse-schedule-text", async (button) => {
    await features.scheduleQuick.parseScheduleQuick(); return;
  });

  onAction("match-schedule-calendar", async (button) => {
    await features.scheduleCalendar.matchScheduleCalendar(); return;
  });

  onAction("remove-schedule-file", async (button) => {
    features.scheduleImports.removeScheduleFile(); return;
  });

  onAction("extract-schedule", async (button) => {
    await features.scheduleImports.extractScheduleFile(); return;
  });

  onAction("focus-schedule-issue", async (button) => {
    features.scheduleReview.focusScheduleDraftIssue(); return;
  });

  onAction("collapse-schedule-review", async (button) => {
    features.scheduleReview.collapseScheduleReview(); return;
  });

  onAction("confirm-schedule", async (button) => {
    await features.scheduleImports.confirmScheduleImport(); return;
  });

  onAction("cancel-schedule", async (button) => {
    if (state.scheduleImportBusy) return;
    if (state.scheduleDraftOrigin === "file") { features.scheduleImports.removeScheduleFile(); return; }
    state.scheduleDrafts = [];
    features.scheduleQuick.setScheduleImportStatus(ui.text("已取消，未添加待确认项目。原文已保留，可修改后重新整理。"));
    features.coreRender.render(); return;
  });

  onAction(["edit-schedule", "delete-schedule", "edit-schedule-course", "delete-schedule-course"], async (button, action) => {
    const userId = state.user.id;
    const group = action.endsWith("-course") ? scheduleManagement.groups(state.scheduleItems).find((entry) => entry.key === button.dataset.key) : null;
    const item = group ? null : state.scheduleItems.find((entry) => entry.docId === button.dataset.doc && entry.courseId === button.dataset.course);
    if (!group && !item) throw new Error(ui.text("找不到这个安排，请刷新日程后重试。"));
    scheduleManagementUi.open({ items: state.scheduleItems, item, group, operation: action.startsWith("edit") ? "edit" : "delete", api,
      isCurrent: () => state.user?.id === userId,
      onBatch: ({ operation, batch, items }) => {
        state.dailyWriteRevision++;
        const selected = new Set(batch.map((entry) => `${entry.courseId}/${entry.docId}`));
        state.scheduleItems = state.scheduleItems.filter((entry) => !selected.has(`${entry.courseId}/${entry.docId}`));
        if (operation === "edit") state.scheduleItems.push(...items.map(scheduleImport.floating));
        features.scheduleDaily.syncDailyEntries();
        if (state.page === "schedule") features.coreRender.render();
        else if (features.scheduleDaily.currentStudyDaily()) { features.studyMaterials.updateStudySchedule(); features.scheduleDaily.showStudyDaily(); }
      },
      onDone: (message) => { setToast(message); if (state.page === "schedule" || features.scheduleDaily.currentStudyDaily()) features.coreRender.render(); }
    });
    return;
  });

  onAction("complete-schedule", async (button) => {
    const item = state.scheduleItems.find((entry) => entry.docId === button.dataset.doc && entry.courseId === button.dataset.course);
    if (!item) throw new Error(ui.text("找不到这个提醒。"));
    if (scheduleImport.completion(item).classMeeting) return;
    await api("/api/schedule/manage", { method: "POST", body: { operation: "edit", items: [{ courseId: item.courseId, docId: item.docId }], patch: { completed: true } } });
    await loadPage("schedule");
    return;
  });
};
