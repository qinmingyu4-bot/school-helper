"use strict";

window.StudyBridgeModules.accountAvatar = function ({
  $, features, prepareProfileImage, profile, root, state, ui
}) {
  const pendingAvatars = new WeakMap();
  // Keep the source and framing only for the lifetime of this unsaved form.
  const avatarDrafts = new WeakMap();
  async function adjustProfileAvatar(input, file) {
    const save = root.querySelector('[data-action="save-profile"]');
    const edit = $("profileAvatarEdit");
    const note = $("profileAvatarNote");
    const status = $("profileSaveStatus");
    if (!edit || !save || input.disabled || save.disabled) return;
    const draft = file ? null : avatarDrafts.get(input);
    const url = profile().avatarUrl;
    if (!file && !draft && !url) return input.click();
    const photos = window.StudyBridgeProfileImages;
    const owner = state.user.id;
    const current = () => input.isConnected && state.user?.id === owner;
    input.disabled = save.disabled = edit.disabled = true;
    let crop, replace = false;
    try {
      const source = file || draft?.source || await photos.savedAvatar(url);
      if (!current()) return;
      const result = await prepareProfileImage(source, "avatar", window, async image => {
        if (!current()) return null;
        crop = await photos.editAvatar(image, ui.text, draft?.crop, () => { replace = true; });
        return crop;
      });
      if (!result || !current()) return;
      pendingAvatars.set(input, result);
      avatarDrafts.set(input, { source, crop });
      edit.querySelector(".avatar-picture").innerHTML = features.accountProfile.profileAvatarHtml({ avatarUrl: result });
      edit.title = ui.text("编辑头像");
      edit.setAttribute("aria-label", edit.title);
      note.textContent = status.textContent = ui.text("头像已调整，保存资料后生效。");
      $("profileAvatarSave").hidden = false;
    } catch (error) {
      if (current()) note.textContent = status.textContent = ui.text(error.message);
    } finally {
      input.disabled = save.disabled = edit.disabled = false;
      if (current()) {
        if (replace) input.click();
        else edit.focus({ preventScroll: true });
      }
    }
  }
  root.addEventListener("click", event => {
    if (event.target.closest("#profileAvatarEdit")) void adjustProfileAvatar($("profileAvatarFile"));
    if (event.target.closest("#profileAvatarSave")) root.querySelector('[data-action="save-profile"]')?.click();
  });
  root.addEventListener("change", event => {
    const input = event.target;
    if (input.id !== "profileAvatarFile" || !input.files[0]) return;
    const file = input.files[0];
    input.value = "";
    void adjustProfileAvatar(input, file);
  });

  root.addEventListener("change", () => queueMicrotask(features.scheduleDrafts.saveScheduleDraft));

  return {
    pendingAvatars
  };
};
