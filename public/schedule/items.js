"use strict";

window.StudyBridgeModules.scheduleItems = function ({
  scheduleImport, state
}) {
  function nextDue() {
    return upcomingScheduleItems()[0] || null;
  }

  function upcomingScheduleItems() {
    const now = Date.now();
    return (state.scheduleItems || [])
      .filter((item) => !item.untimed && !scheduleImport.completion(item, now).completedAt && item.startsAt && new Date(item.startsAt).getTime() >= now)
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  }

  return {
    nextDue, upcomingScheduleItems
  };
};
