const { test } = require("node:test");
const assert = require("node:assert/strict");
const ui = require("../public/i18n");
const common = { ui, esc: value => String(value).replaceAll("<", "&lt;"), pageHeader: () => "" };

test("calendar and checklist share current drafts and live cancellation state", () => {
  const state = {
    scheduleManualDraft: { title: "<exam>" }, scheduleQuickText: "meeting",
    scheduleDrafts: [], scheduleVoicePhase: "idle", scheduleUploadFile: { name: "notes.pdf" }
  };
  const deps = {
    ...common, state, dailyChecklist: { entry: () => "", render: () => "checklist-only" },
    scheduleCalendarView: { renderParts: () => ({ calendar: "", agenda: "" }), courseManagementHtml: () => "" },
    scheduleMonthModel: () => ({ month: "2026-12", selectedDate: "2026-12-15" }),
    scheduleVoiceRecorder: { supported: false }, scheduleClockSignature: model => model.selectedDate
  };
  const { schedulePage } = require("../public/schedule-page")(deps);
  const initial = schedulePage();
  assert.match(initial, /&lt;exam>/);
  assert.match(initial, /data-action="cancel-schedule-parse" hidden/);
  assert.equal(state.scheduleClockSignature, "2026-12-15");
  state.scheduleImportBusy = true;
  deps.quickPending = true;
  assert.doesNotMatch(schedulePage(), /data-action="cancel-schedule-parse" hidden/);
  assert.match(schedulePage(), /data-action="remove-schedule-file"[^>]*disabled/);
  deps.quickPending = false;
  deps.extracting = true;
  assert.doesNotMatch(schedulePage(), /data-action="remove-schedule-file"[^>]*disabled/);
  state.dailyView = "today";
  assert.match(schedulePage(), /checklist-only/);
  assert.equal(state.scheduleQuickText, "meeting");
});
