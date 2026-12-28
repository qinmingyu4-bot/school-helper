"use strict";

window.StudyBridgeModules.coreActions = function ({
  adminUsage, features, feedbackView, onAction, openPlusPlans, storageView
}) {
  onAction(["preview-daily-checklist", "preview-course-notes"], async (button) => {
    features.studyWorkspace.openStudyToolPreview(button);
  });

  onAction("open-feedback", async () => {
    feedbackView.open();
  });

  onAction("plus-plans", async () => {
    openPlusPlans();
  });

  onAction("open-storage", async () => {
    storageView?.open();
  });

  onAction("user-usage", async (button) => {
    adminUsage.toggle(button.dataset.id);
  });

  onAction("daily-*", async (button) => {
    await features.scheduleDaily.handleDailyAction(button);
  });
};
