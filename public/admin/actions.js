"use strict";

window.StudyBridgeModules.adminActions = function ({
  features, onAction, runtime
}) {
  onAction("refresh-release-queue", features.adminReleases.refreshReleaseQueue);
  onAction("toggle-hidden-releases", features.adminReleases.toggleHiddenReleases);
  onAction("set-release-visibility", async (button) => {
    return features.adminReleases.saveReleaseMark(button.dataset.releaseVisibility, "hidden", !runtime.releaseQueueView.showHidden);
  });
};
