"use strict";

window.StudyBridgeModules.accountSessionActions = function ({
  appearanceController, canAccessAdminConsole, classmateNotifications, classmatePendingMessages,
  creativeTools, dmAttachments, features, learningLoop, loadPage, mailboxView, onAction, root, runtime,
  state, studyDrafts, studyReplies, studyTasks, uploadPreviewUrls
}) {
  onAction("open-push-settings", async () => {
    appearanceController.open(); document.querySelector('[data-settings-section="reminders"]')?.click();
  });

  onAction("logout", async () => {
    const result = await features.coreBoot.apiWithTimeout("/api/auth/logout", { method: "POST" });
    runtime.pageLoadGeneration++;
    features.studyHistory.releaseStudyView();
    studyDrafts.clear();
    window.StudyBridgeDocsStudy?.mount(null, {});
    learningLoop.reset();
    classmateNotifications.stop();
    dmAttachments.reset();
    classmatePendingMessages.clear();
    mailboxView.reset();
    creativeTools.reset();
    runtime.scheduleQuickRequest?.abort();
    runtime.scheduleExtractionRequest?.abort();
    features.scheduleQuick.cancelScheduleVoice(); state.scheduleVoiceFile = null;
    appearanceController.reset();
    for (const url of uploadPreviewUrls.values()) URL.revokeObjectURL(url);
    uploadPreviewUrls.clear();
    clearTimeout(runtime.learningStyleTimer);
    runtime.learningStyleEditor?.saver.dispose();
    runtime.learningStyleEditor = null;
    for (const reply of studyReplies.values()) reply.controller.abort();
    runtime.deferredStudyReply = null; runtime.deferredStudyTasks = false;
    studyTasks?.clear();
    features.studyHistory.studyHistoryCache.clear();
    localStorage.removeItem("studybridge.page");
    location.replace(result?.betaSignedOut === true ? "/beta/signed-out" : "/login");
    return true;
  });

  onAction("mode-student", async (button) => {
    const destination = state.mode === "admin" ? "menu" : "study";
    state.mode = "student";
    localStorage.setItem("studybridge.mode", "student");
    await loadPage(destination);
    if (destination === "menu" && state.page === "menu") root.querySelector(".side-nav button")?.focus();
  });

  onAction("mode-admin", async () => {
    if (!canAccessAdminConsole()) return;
    state.adminSection = "overview";
    state.mode = "admin";
    localStorage.setItem("studybridge.mode", "admin");
    await loadPage("admin");
  });
};
