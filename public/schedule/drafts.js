"use strict";

window.StudyBridgeModules.scheduleDrafts = function ({
  api, root, runtime, state, ui
}) {
  const syncScheduleTimeZone = window.StudyBridgePush.createTimeZoneSync({ api, getUser: () => state.user });
  setInterval(() => { if (!document.hidden) void syncScheduleTimeZone(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void syncScheduleTimeZone(); });

  let draftStorage;
  try { draftStorage = localStorage; } catch { /* Continue with visible storage failure feedback. */ }
  const durableDrafts = window.StudyBridgeDrafts.create(draftStorage);
  const scheduleDraftFields = ["scheduleDrafts", "scheduleSource", "scheduleDraftOrigin", "scheduleQuickText", "scheduleCalendar", "scheduleCalendarDraft", "scheduleFromDate", "scheduleImportedCourses", "scheduleImportOpen", "scheduleManualOpen"];
  const scheduleDraftDefaults = Object.fromEntries(scheduleDraftFields.map(key => [key, structuredClone(state[key] ?? null)]));
  let draftOwner = "";
  function saveScheduleDraft() {
    if (!draftOwner || state.user?.id !== draftOwner) return;
    runtime.draftSaveError = !durableDrafts.write(draftOwner, "schedule", Object.fromEntries(scheduleDraftFields.map(key => [key, state[key]])));
    root.querySelectorAll("[data-draft-storage]").forEach(el => { el.textContent = ui.text(runtime.draftSaveError ? "本机草稿保存失败，请保留页面。" : "草稿仅保存在本机，确认后才加入账号日程。"); });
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
  root.addEventListener("input", () => queueMicrotask(saveScheduleDraft));

  return {
    saveScheduleDraft, syncScheduleDraft, syncScheduleTimeZone
  };
};
