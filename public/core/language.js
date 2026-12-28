"use strict";

window.StudyBridgeModules.coreLanguage = function ({
  $, classmateNotifications, features, root, state, ui
}) {
  ui.subscribe(() => {
    if (root.querySelector(".app-startup")) return;
    features.classmatesBadges.showClassmateMessageToast(classmateNotifications.currentToast());
    const fields = Array.from(root.querySelectorAll("input, textarea, select")).filter((field) => field.id && !field.matches("[data-interface-language]"))
      .map((field) => ({ id: field.id, value: field.value, checked: field.checked, files: field.files, start: field.selectionStart, end: field.selectionEnd }));
    const activeId = document.activeElement?.id;
    features.coreRender.render();
    for (const field of fields) {
      const target = $(field.id);
      if (!target) continue;
      if (target.type === "file") { if (field.files?.length) target.files = field.files; continue; }
      target.value = field.value; target.checked = field.checked;
      if (field.id === activeId) {
        target.focus({ preventScroll: true });
        if (["textarea", "input"].includes(target.tagName.toLowerCase()) && typeof field.start === "number") target.setSelectionRange(field.start, field.end);
      }
    }
    document.title = ui.text(state.user ? "学习空间 · StudyBridge" : "登录 · StudyBridge");
    features.accountAuth.updateEmailCooldown();
  });
  document.addEventListener("load", (event) => {
    if (event.target.matches?.("[data-profile-avatar]")) event.target.setAttribute("data-profile-avatar-loaded", "");
  }, true);
};
