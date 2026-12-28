"use strict";

window.StudyBridgeModules.classmatesPage = function ({
  $, api, classmatePendingMessages, directAttachments, dmAttachments, esc, features, initials, loadPage, onActions,
  profile, root, runtime, setToast, state, ui
}) {
  const {
    classmatesPage, loadClassmates, readClassmateDirectory, classmateActions,
    captureClassmateList, updateClassmateMutationButtons
  } = window.StudyBridgeClassmatesPage({
    headerDailyEntry: features.coreShell.headerDailyEntry,
    api, ui, state, esc, pageHeader: features.coreShell.pageHeader, profile, initials, formatDate: features.coreText.formatDate,
    classmatePendingMessages, dmAttachments, directAttachments, root, $, render: (...args) => features.coreRender.render(...args), loadPage,
    readFiles: (...args) => features.studyUploads.readFiles(...args), setToast, syncClassmatesLive: (...args) => features.classmatesLive.syncClassmatesLive(...args), updateClassmatesLiveView: (...args) => features.classmatesLive.updateClassmatesLiveView(...args),
    get generation() { return runtime.classmatesGeneration; },
    invalidateChat() { runtime.classmatesGeneration++; }
  });
  onActions(classmateActions);

  return {
    captureClassmateList, classmatesPage, loadClassmates, readClassmateDirectory,
    updateClassmateMutationButtons
  };
};
