"use strict";

window.StudyBridgeModules.classmatesEvents = function ({
  classmateNotifications, features, handleAction, runtime
}) {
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
      void features.adminActivity.reportUserActivity();
      void features.classmatesLive.syncClassmatesLive();
    }
  });
  window.addEventListener("online", () => { void classmateNotifications.refresh(); void features.classmatesLive.syncClassmatesLive(); });
  window.addEventListener("pagehide", () => { classmateNotifications.stop(); features.classmatesLive.stopClassmatesLive(); features.scheduleQuick.cancelScheduleVoice(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) features.scheduleQuick.cancelScheduleVoice(); });
  window.addEventListener("pageshow", features.classmatesLive.startClassmatesLive);
};
