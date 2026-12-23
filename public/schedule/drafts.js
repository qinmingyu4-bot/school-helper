"use strict";

window.StudyBridgeModules.scheduleDrafts = function ({
  api, features, root, state, ui
}) {
  const syncScheduleTimeZone = window.StudyBridgePush.createTimeZoneSync({ api, getUser: () => state.user });
  setInterval(() => { if (!document.hidden) void syncScheduleTimeZone(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void syncScheduleTimeZone(); });

  let draftStorage;
  try { draftStorage = localStorage; } catch { /* Continue with visible storage failure feedback. */ }
  const durableDrafts = window.StudyBridgeDrafts.create(draftStorage);
  const scheduleDraftFields = ["scheduleDrafts", "scheduleSource", "scheduleDraftOrigin", "scheduleQuickText", "scheduleCalendar", "scheduleCalendarDraft", "scheduleFromDate", "scheduleImportedCourses", "scheduleImportOpen", "scheduleManualOpen"];
  const scheduleDraftDefaults = Object.fromEntries(scheduleDraftFields.map(key => [key, structuredClone(state[key] ?? null)]));
  let draftOwner = "", draftSaveError = false;
  function saveScheduleDraft() {
    if (!draftOwner || state.user?.id !== draftOwner) return;
    draftSaveError = !durableDrafts.write(draftOwner, "schedule", Object.fromEntries(scheduleDraftFields.map(key => [key, state[key]])));
    root.querySelectorAll("[data-draft-storage]").forEach(el => { el.textContent = ui.text(draftSaveError ? "本机草稿保存失败，请保留页面。" : "草稿仅保存在本机，确认后才加入账号日程。"); });
  }
  function syncScheduleDraft() {
    const next = state.user?.id || "";
    if (next !== draftOwner) {
      draftOwner = next;
      const saved = durableDrafts.read(next, "schedule");
      for (const key of scheduleDraftFields) state[key] = structuredClone(scheduleDraftDefaults[key]);
      if (saved && Array.isArray(saved.scheduleDrafts) && saved.scheduleDrafts.length <= 1000) for (const key of scheduleDraftFields) if (key in saved) state[key] = saved[key];
    } else saveScheduleDraft();
  }
  window.addEventListener("pagehide", saveScheduleDraft);
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveScheduleDraft(); });
  root.addEventListener("input", event => {
    const field = event.target, paperId = field.form?.dataset.practicePaper;
    if (!paperId || !/^q[1-9]\d{0,2}$/.test(field.name)) return;
    features.studyWorkspace.savePracticeDraft(paperId, { ...features.studyWorkspace.practiceDraft(paperId), [field.name.slice(1)]: field.value });
    field.form.querySelector("[data-practice-status]").textContent = "";
  });
  root.addEventListener("submit", event => {
    const form = event.target, paperId = form.dataset.practicePaper;
    if (!paperId) return;
    event.preventDefault();
    if (form.querySelector('button[type="submit"]').disabled) return;
    const status = form.querySelector("[data-practice-status]");
    const answers = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name.slice(1), String(value).trim()]).filter(([, value]) => value));
    if (!Object.keys(answers).length) {
      status.textContent = ui.text("请至少完成一道题再提交。");
      return;
    }
    features.studyWorkspace.savePracticeDraft(paperId, answers);
    void features.studyReplies.sendStudyChat({ action: "submit", paperId, answers }).catch(error => {
      if (form.isConnected) status.textContent = error.message;
    });
  });
  root.addEventListener("input", () => queueMicrotask(saveScheduleDraft));
  root.addEventListener("change", () => queueMicrotask(saveScheduleDraft));

  return {
    syncScheduleTimeZone,
    get draftSaveError() { return draftSaveError; }, set draftSaveError(value) { draftSaveError = value; },
    syncScheduleDraft
  };
};
