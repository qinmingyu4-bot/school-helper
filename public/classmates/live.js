"use strict";

window.StudyBridgeModules.classmatesLive = function ({
  api, classmateMutations, classmateNotifications, classmatePendingMessages, classmateReadPending, esc,
  features, mobileNavigation, root, runtime, setToast, state, ui
}) {
  let classmatesPoll = null;
  let classmatesSyncing = false;
  let classmatesSyncQueued = false;
  let classmatesGeneration = 0;

  function classmateUnreadDot() {
    return `<i class="classmate-unread-dot" data-classmates-unread role="img" aria-label="${esc(ui.text("有未读消息"))}" ${classmateNotifications.hasUnread() ? "" : "hidden"}></i>`;
  }

  function isClassmateChatVisible(chatId) {
    if (state.page !== "classmates" || !state.classmateChatOpen || state.classmateProfileOpen
      || state.activeClassmateId !== chatId || document.querySelector("dialog[open]")) return false;
    const mobile = mobileNavigation.snapshot();
    return !(mobile.active && (mobile.view !== "page" || mobile.panel))
      && root.querySelector(".chat-panel")?.dataset.chatId === chatId;
  }

  function showClassmateMessageToast(message) {
    document.querySelector(".classmate-message-toast")?.remove();
    if (!message) return;
    const toast = document.createElement("aside");
    toast.className = "classmate-message-toast";
    toast.innerHTML = `<div role="status" aria-live="polite" aria-atomic="true"><strong>${esc(ui.text("同学新消息"))}</strong><p>${esc(ui.text("你收到了一条新消息，可前往「同学」查看。"))}</p></div><button type="button" aria-label="${esc(ui.text("关闭消息提醒"))}">×</button>`;
    toast.querySelector("button").addEventListener("click", () => classmateNotifications.dismissToast());
    document.body.append(toast);
  }

  function updateClassmateUnreadDots() {
    root.querySelectorAll("[data-classmates-unread]").forEach((dot) => {
      dot.hidden = !classmateNotifications.hasUnread();
      dot.setAttribute("aria-label", ui.text("有未读消息"));
    });
    root.querySelectorAll('[data-mobile-action="menu"]').forEach((button) => {
      button.setAttribute("aria-label", ui.text(classmateNotifications.hasUnread() ? "返回主菜单，有同学未读消息" : "返回主菜单"));
    });
  }

  function stopClassmatesLive() {
    clearInterval(classmatesPoll);
    classmatesPoll = null;
    classmatesSyncQueued = false;
    classmatesGeneration += 1;
  }

  function startClassmatesLive() {
    classmateNotifications.reconcileToast();
    classmateNotifications.sync();
    if (!state.user || state.mode === "admin" || state.page !== "classmates") {
      stopClassmatesLive();
      return;
    }
    if (classmatesPoll) return;
    // Reconcile missed events, including updates handled by another server instance.
    classmatesPoll = setInterval(() => void syncClassmatesLive(), 5000);
  }

  async function syncClassmatesLive() {
    if (!state.user || state.mode === "admin" || state.page !== "classmates" || document.hidden) return;
    if (classmatesSyncing || state.busy) {
      classmatesSyncQueued = true;
      return;
    }
    classmatesSyncing = true;
    classmatesSyncQueued = false;
    const generation = classmatesGeneration;
    const userId = state.user.id;
    const chatId = state.activeClassmateId;
    const chatOpen = state.classmateChatOpen;
    const isCurrent = () => state.user?.id === userId && generation === classmatesGeneration && state.page === "classmates"
      && !state.busy && chatId === state.activeClassmateId && chatOpen === state.classmateChatOpen;
    try {
      if (chatOpen && chatId) {
        const before = state.directMessages;
        const dm = await api(`/api/classmates/${chatId}/messages`);
        if (!isCurrent() || state.directMessages !== before || classmatePendingMessages.has(JSON.stringify([userId, chatId]))) return;
        state.directMessages = dm.messages || [];
        state.directMessageReadIds = dm.readMessageIds || [];
      } else {
        const classmates = await api("/api/classmates");
        if (!isCurrent()) return;
        state.classmates = classmates;
      }
      updateClassmatesLiveView();
      requestAnimationFrame(acknowledgeClassmateRead);
    } catch (error) {
      if (isCurrent() && error.status === 401) stopClassmatesLive();
      if (isCurrent() && chatOpen && error.status === 404) {
        state.classmateChatOpen = false;
        state.activeClassmateId = "";
        classmatesSyncQueued = true;
        features.coreRender.render();
      }
    } finally {
      classmatesSyncing = false;
      if (classmatesSyncQueued) {
        classmatesSyncQueued = false;
        void syncClassmatesLive();
      }
    }
  }

  function updateClassmatesLiveView() {
    if (state.classmateChatOpen && state.classmateProfileOpen) {
      const current = root.querySelector(".peer-profile-body");
      if (!current) {
        features.coreRender.render();
        return;
      }
      const template = document.createElement("template");
      template.innerHTML = features.classmatesView.classmatesPage();
      features.scheduleDaily.syncDailyEntries(template.content);
      for (const selector of [".dm-header", ".peer-profile-body"]) {
        const element = root.querySelector(selector);
        const next = template.content.querySelector(selector);
        if (element.innerHTML !== next.innerHTML) element.innerHTML = next.innerHTML;
      }
      return;
    }
    const panel = root.querySelector(".chat-panel");
    if (state.classmateChatOpen ? !panel || panel.dataset.chatId !== state.activeClassmateId : Boolean(panel || root.querySelector(".peer-profile-page"))) {
      features.coreRender.render();
      return;
    }
    const template = document.createElement("template");
    template.innerHTML = features.classmatesView.classmatesPage();
    if (state.classmateChatOpen) features.scheduleDaily.syncDailyEntries(template.content);
    const selectors = state.classmateChatOpen ? [".dm-header", ".dm-file-queue"] : [".friend-list", ".request-box"];
    for (const selector of selectors) {
      const current = root.querySelector(selector);
      const next = template.content.querySelector(selector);
      if (current.innerHTML === next.innerHTML) continue;
      if (selector === ".request-box") next.open = current.open;
      current.replaceWith(next);
    }
    updateClassmateMutationButtons();
    if (!panel) return;
    const list = panel.querySelector(".dm-list");
    const nextList = template.content.querySelector(".dm-list");
    if (list.innerHTML === nextList.innerHTML) return;
    const nearBottom = list.scrollHeight - list.clientHeight - list.scrollTop < 64;
    const scrollTop = list.scrollTop;
    list.innerHTML = nextList.innerHTML;
    list.scrollTop = nearBottom ? list.scrollHeight : scrollTop;
  }

  async function acknowledgeClassmateRead() {
    if (document.hidden || state.page !== "classmates" || !state.classmateChatOpen || state.classmateProfileOpen || state.busy) return;
    const mobile = mobileNavigation.snapshot();
    if (mobile.active && (mobile.view !== "page" || mobile.panel)) return;
    const chatId = state.activeClassmateId;
    const userId = state.user?.id;
    if (root.querySelector(".chat-panel")?.dataset.chatId !== chatId) return;
    const messageIds = state.directMessageReadIds.filter((id) => !classmateReadPending.has(id)).slice(0, 10000);
    if (!messageIds.length) return;
    messageIds.forEach((id) => classmateReadPending.add(id));
    try {
      const result = await api(`/api/classmates/${chatId}/read`, { method: "POST", body: { messageIds } });
      if (state.user?.id !== userId) return;
      const mate = state.classmates?.classmates.find((item) => item.id === chatId);
      if (mate) mate.unreadCount = result.unreadCount;
      if (state.activeClassmateId === chatId) {
        const read = new Set(messageIds);
        state.directMessageReadIds = state.directMessageReadIds.filter((id) => !read.has(id));
      }
      if (state.page === "classmates") updateClassmatesLiveView();
      void classmateNotifications.refresh();
    } catch {
      // Retry acknowledgement on the next automatic sync after a connection failure.
    } finally {
      messageIds.forEach((id) => classmateReadPending.delete(id));
    }
  }

  function classmateMutationKey(button) {
    const action = button.dataset.action;
    const target = action === "send-dm" ? state.activeClassmateId : button.dataset.id || "";
    return JSON.stringify([state.user?.id, action.startsWith("friend-") ? "friend-response" : action, target]);
  }

  function updateClassmateMutationButtons() {
    root.querySelectorAll('[data-action="add-classmate"], [data-action="friend-accept"], [data-action="friend-ignore"], [data-action="send-dm"]').forEach((button) => {
      button.disabled = classmateMutations.has(classmateMutationKey(button)) || (button.dataset.action === "send-dm" && (!state.activeClassmateId || state.busy));
      if (button.dataset.action === "send-dm") {
        const sending = classmateMutations.has(classmateMutationKey(button));
        button.classList.toggle("is-sending", sending);
        button.setAttribute("aria-busy", String(sending));
        button.setAttribute("aria-label", sending ? ui.text("正在发送") : ui.text("发送消息"));
        const status = root.querySelector(".dm-send-status");
        if (status) status.textContent = sending ? ui.text("正在发送… 请稍候") : ui.text("可粘贴截图或拖入文件 · 单个 12 MB，合计 20 MB");
        root.querySelectorAll('[data-action="remove-dm-file"]').forEach((remove) => { remove.disabled = sending; });
      }
    });
  }

  async function runClassmateMutation(button, work) {
    const key = classmateMutationKey(button);
    if (classmateMutations.has(key)) return;
    const userId = state.user?.id, generation = runtime.pageLoadGeneration;
    const isCurrent = () => state.user?.id === userId && state.page === "classmates" && runtime.pageLoadGeneration === generation;
    classmateMutations.add(key);
    updateClassmateMutationButtons();
    try {
      await work(isCurrent, userId);
    } catch (error) {
      if (isCurrent()) { setToast(error.message); features.coreRender.render(); }
    } finally {
      classmateMutations.delete(key);
      updateClassmateMutationButtons();
    }
  }

  return {
    get classmatesSyncQueued() { return classmatesSyncQueued; }, set classmatesSyncQueued(value) { classmatesSyncQueued = value; },
    get classmatesGeneration() { return classmatesGeneration; }, set classmatesGeneration(value) { classmatesGeneration = value; },
    classmateUnreadDot, isClassmateChatVisible, showClassmateMessageToast, updateClassmateUnreadDots,
    stopClassmatesLive, startClassmatesLive, syncClassmatesLive, updateClassmatesLiveView,
    acknowledgeClassmateRead, updateClassmateMutationButtons, runClassmateMutation
  };
};
