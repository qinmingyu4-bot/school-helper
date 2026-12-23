"use strict";

window.StudyBridgeModules.classmatesActions = function ({
  $, api, classmatePendingMessages, directAttachments, dmAttachments, features, loadPage, onAction, root,
  runtime, setToast, state, ui
}) {
  onAction("refresh-classmates", async (button) => {
    await loadPage("classmates");
    return;
  });

  onAction("add-classmate", async (button) => {
    const sbId = $("classmateSbId")?.value || "";
    await features.classmatesLive.runClassmateMutation(button, async (isCurrent, userId) => {
      const data = await api("/api/classmates", { method: "POST", body: { sbId } });
      if (state.user?.id !== userId) return;
      if ($("classmateSbId")?.value === sbId) $("classmateSbId").value = "";
      if (runtime.classmateListDraft === sbId) runtime.classmateListDraft = "";
      if (!isCurrent()) return;
      setToast(data.status === "connected" ? ui.text("已经成为同学，可以聊天了。") : ui.text("好友申请已发送，等待对方通过。"));
      await loadPage("classmates");
    });
    return;
  });

  onAction(["friend-accept", "friend-ignore"], async (button, action) => {
    await features.classmatesLive.runClassmateMutation(button, async (isCurrent) => {
      await api(`/api/classmate-requests/${button.dataset.id}`, { method: "PATCH", body: { action: action === "friend-accept" ? "accept" : "ignore" } });
      if (isCurrent()) await loadPage("classmates");
    });
    return;
  });

  onAction("select-classmate", async (button) => {
    const chatId = button.dataset.id;
    runtime.classmateListScroll = window.scrollY;
    runtime.classmateListDraft = $("classmateSbId")?.value || "";
    runtime.classmateRequestsOpen = root.querySelector(".request-box")?.open || false;
    state.activeClassmateId = chatId;
    state.classmateChatOpen = true;
    state.classmateProfileOpen = false;
    state.directMessages = [];
    state.directMessageReadIds = [];
    await loadPage("classmates");
    if (state.classmateChatOpen && state.activeClassmateId === chatId) window.scrollTo(0, 0);
    return;
  });

  onAction("back-classmates", async (button) => {
    features.classmatesLive.classmatesGeneration += 1;
    state.busy = false;
    state.classmateChatOpen = false;
    state.classmateProfileOpen = false;
    features.coreRender.render();
    window.scrollTo(0, runtime.classmateListScroll);
    root.querySelector(`.friend-row[data-id="${CSS.escape(state.activeClassmateId)}"]`)?.focus({ preventScroll: true });
    void features.classmatesLive.syncClassmatesLive();
    return;
  });

  onAction("view-classmate-profile", async (button, action) => {
    const list = root.querySelector(".dm-list");
    if (!list || !state.classmateChatOpen) return;
    runtime.classmateProfileChatScroll = list.scrollTop;
    runtime.classmateProfileChatAtBottom = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
    state.classmateProfileOpen = true;
    features.coreRender.render();
    root.querySelector("[data-action='back-classmate-chat']")?.focus({ preventScroll: true });
    return;
  });

  onAction("back-classmate-chat", async (button) => {
    state.classmateProfileOpen = false;
    features.coreRender.render();
    const list = root.querySelector(".dm-list");
    if (list) list.scrollTop = runtime.classmateProfileChatAtBottom ? list.scrollHeight : runtime.classmateProfileChatScroll;
    root.querySelector(".dm-header .peer-avatar-button")?.focus({ preventScroll: true });
    void features.classmatesLive.syncClassmatesLive();
    return;
  });

  onAction("attach-dm", async (button) => {
    $("dmFiles")?.click(); return;
  });

  onAction("remove-dm-file", async (button) => {
    dmAttachments.remove(Number(button.dataset.index)); features.coreRender.render(); return;
  });

  onAction("send-dm", async (button) => {
    if (!state.activeClassmateId) throw new Error(ui.text("请先选择一位同学。"));
    const chatId = state.activeClassmateId;
    const input = $("dmInput");
    const draft = input?.value || "";
    const content = draft.trim();
    if ((!content && !dmAttachments.files().length) || button.disabled || state.busy) return;
    const sent = dmAttachments.snapshot(draft);
    await features.classmatesLive.runClassmateMutation(button, async (isCurrent, userId) => {
      const key = JSON.stringify([userId, chatId]);
      const pending = { mine: true, pending: true, content,
        attachmentPreview: sent.files.length ? directAttachments.renderPending(sent.files, dmAttachments.preview) : "" };
      classmatePendingMessages.set(key, pending);
      let result;
      try {
        features.classmatesLive.updateClassmatesLiveView();
        const list = root.querySelector(".dm-list");
        if (list) list.scrollTop = list.scrollHeight;
        const attachments = sent.files.length ? await features.studyUploads.readFiles(sent.files, directAttachments.fileBytes) : [];
        if (state.user?.id !== userId) return;
        result = await api(`/api/classmates/${chatId}/messages`, { method: "POST", body: { content, attachments, clientId: sent.clientId } });
      } finally {
        classmatePendingMessages.delete(key);
        if (!result && state.user?.id === userId && state.page === "classmates" && state.classmateChatOpen && state.activeClassmateId === chatId) features.classmatesLive.updateClassmatesLiveView();
      }
      if (state.user?.id !== userId) return;
      dmAttachments.sent(sent);
      const currentInput = root.querySelector(".chat-panel")?.dataset.chatId === chatId ? $("dmInput") : null;
      if (currentInput?.value === draft) currentInput.value = "";
      if (state.directMessageDrafts[chatId] === draft) state.directMessageDrafts[chatId] = "";
      if (state.page !== "classmates" || !state.classmateChatOpen || state.activeClassmateId !== chatId) return;
      const message = result.message;
      if (!state.directMessages.some((item) => item.id === message.id)) state.directMessages = [...state.directMessages, message].slice(-80);
      features.classmatesLive.updateClassmatesLiveView();
      const list = root.querySelector(".dm-list");
      if (list) list.scrollTop = list.scrollHeight;
      $("dmInput")?.focus({ preventScroll: true });
    });
    return;
  });
};
