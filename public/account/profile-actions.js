"use strict";

window.StudyBridgeModules.accountProfileActions = function ({
  $, features, onAction, prepareProfileImage, runtime, saveWorkspaceProfile, setToast, state, ui
}) {
  onAction("save-profile", async (button) => {
    const owner = state.user?.id, visit = runtime.pageLoadGeneration;
    const current = () => owner && state.user?.id === owner && state.page === "profile" && visit === runtime.pageLoadGeneration;
    if (await window.StudyBridgeSettings.saveProfilePage(button, {
      field: $, prepareProfileImage, pendingAvatars: features.accountAvatar.pendingAvatars, save: saveWorkspaceProfile, current
    }) && current()) {
      setToast(ui.text("资料已保存。"));
      features.coreRender.render();
    }
  });
};
