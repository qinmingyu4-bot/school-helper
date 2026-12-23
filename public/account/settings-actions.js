"use strict";

window.StudyBridgeModules.accountSettingsActions = function ({
  $, api, appearanceController, canManageInvites, features, feedbackView, loadPage, onAction, openPlusPlans,
  prepareProfileImage, root, runtime, setToast, state, storageView, ui
}) {
  onAction("open-feedback", async (button) => {
    feedbackView.open(); return;
  });

  onAction("plus-plans", async (button) => {
    openPlusPlans(); return;
  });

  onAction("open-storage", async (button) => {
    storageView?.open(); return;
  });

  onAction("settings", async (button) => {
    features.scheduleQuick.cancelScheduleVoice();
    clearTimeout(runtime.learningStyleTimer);
    if ($("englishTerms")) void features.accountProfile.captureLearningStyle().saver.flush().catch(() => {});
    appearanceController.open();
    return;
  });

  onAction("open-push-settings", async (button) => {
    appearanceController.open(); document.querySelector('[data-settings-section="reminders"]')?.click(); return;
  });

  onAction("mode-student", async (button) => {
    const destination = state.mode === "admin" ? "menu" : "study";
    state.mode = "student";
    localStorage.setItem("studybridge.mode", "student");
    await loadPage(destination);
    if (destination === "menu" && state.page === "menu") root.querySelector(".side-nav button")?.focus();
    return;
  });

  onAction("mode-admin", async (button) => {
    if (!canManageInvites()) return;
    state.mode = "admin";
    localStorage.setItem("studybridge.mode", "admin");
    await loadPage("admin");
    return;
  });

  onAction("save-prefs", async (button) => {
    clearTimeout(runtime.learningStyleTimer);
    await features.accountProfile.captureLearningStyle().saver.flush();
    setToast(ui.text("偏好已保存。"));
    features.coreRender.render();
    return;
  });

  onAction("save-profile", async (button) => {
    if (button.disabled) return;
    button.disabled = true;
    const label = button.textContent;
    button.textContent = ui.text("正在处理照片并保存…");
    const message = $("profileSaveStatus");
    if (message) message.textContent = ui.text("正在处理照片并保存…");
    const userId = state.user.id;
    const values = { name: $("profileName")?.value || "", school: $("profileSchool")?.value || "", campus: $("profileCampus")?.value || "", faculty: $("profileFaculty")?.value || "", major: $("profileMajor")?.value || "", sbId: $("profileSbId")?.value || "" };
    const avatar = $("profileAvatarFile")?.files?.[0], cover = $("profileCoverFile")?.files?.[0];
    let data;
    try {
      if (avatar) values.avatarUrl = await prepareProfileImage(avatar, "avatar");
      if (cover) values.backgroundUrl = await prepareProfileImage(cover, "cover");
      if (state.user?.id !== userId) return;
      data = await api("/api/me/profile?view=workspace", { method: "PUT", body: values });
    } catch (error) {
      if (message) message.textContent = error.message || ui.text("保存失败，请重试。");
      return;
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
    if (state.user?.id !== userId) return;
    state.user = data.user;
    setToast(ui.text("资料已保存。"));
    await loadPage("profile");
    return;
  });
};
