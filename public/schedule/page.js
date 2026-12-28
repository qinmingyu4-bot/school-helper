"use strict";

window.StudyBridgeModules.schedulePage = function ({
  dailyChecklist, esc, features, runtime, scheduleCalendarView, scheduleVoiceRecorder, state, ui
}) {
  const { schedulePage } = window.StudyBridgeSchedulePage({
    ui, state, esc, pageHeader: features.coreShell.pageHeader, dailyChecklist, dailyOptions: features.scheduleDaily.dailyPanel.options, scheduleCalendarView, scheduleMonthModel: (...args) => features.scheduleQuick.scheduleMonthModel(...args),
    scheduleClockSignature: (...args) => features.scheduleReview.scheduleClockSignature(...args), dueText: features.coreText.dueText, scheduleReviewHtml: (...args) => features.scheduleReview.scheduleReviewHtml(...args), scheduleVoiceRecorder,
    get quickPending() { return Boolean(runtime.scheduleQuickRequest); },
    get extracting() { return Boolean(runtime.scheduleExtractionRequest); }
  });

  return {
    schedulePage
  };
};
