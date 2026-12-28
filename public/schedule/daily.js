"use strict";

window.StudyBridgeModules.scheduleDaily = function ({
  $, api, dailyChecklist, features, loadPage, mobileNavigation, root, runtime, state, studyReplyKey, ui
}) {
  const dailyPanel = window.StudyBridgeDailyPanel({
    $, root, ui, state, dailyChecklist, api, loadScheduleItems: (...args) => features.scheduleCalendar.loadScheduleItems(...args), updateStudySchedule: features.studyMaterials.updateStudySchedule, studyReplyKey, render: (...args) => features.coreRender.render(...args), loadPage, mobileNavigation, generationNow: () => runtime.pageLoadGeneration
  });
  const { syncDailyEntries, refreshStudyDailyIfIdle, syncStudyDaily, currentStudyDaily, handleDailyAction, refreshDailyPreview, showStudyDaily, handleStudyDaily, dailyWrites } = dailyPanel;

  return {
    currentStudyDaily, dailyPanel, dailyWrites, handleDailyAction, handleStudyDaily, refreshDailyPreview,
    refreshStudyDailyIfIdle, showStudyDaily, syncDailyEntries, syncStudyDaily
  };
};
