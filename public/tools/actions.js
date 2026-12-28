"use strict";

window.StudyBridgeModules.toolsActions = function ({
  creativeTools, features, onAction
}) {
  onAction("creative-*", async (button) => {
    await creativeTools.handle(button, features.toolsWorkspace.creativeContext());
  });
};
