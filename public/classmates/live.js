"use strict";

window.StudyBridgeModules.classmatesLive = function ({
  api, classmateNotifications, classmatePendingMessages, classmateReadPending, features, mobileNavigation,
  root, runtime, state
}) {
  function stopClassmatesLive() {
    clearInterval(runtime.classmatesPoll);
    runtime.classmatesPoll = null;
    runtime.classmatesSyncQueued = false;
    runtime.classmatesGeneration += 1;
  }

  function startClassmatesLive() {
    classmateNotifications.reconcileToast();
    classmateNotifications.sync();
    if (!state.user || state.mode === "admin" || state.page !== "classmates") {
      stopClassmatesLive();
      return;
    }
    if (runtime.classmatesPoll) return;
    // Reconcile missed events, including updates handled by another server instance.
    runtime.classmatesPoll = setInterval(() => void syncClassmatesLive(), 5000);
  }

  async function syncClassmatesLive() {
    if (!state.user || state.mode === "admin" || state.page !== "classmates" || document.hidden) return;
    if (runtime.classmatesSyncing || state.busy) {
      runtime.classmatesSyncQueued = true;
      return;
    }
    runtime.classmatesSyncing = true;
    runtime.classmatesSyncQueued = false;
    const generation = runtime.classmatesGeneration;
    const userId = state.user.id;
    const chatId = state.activeClassmateId;
    const chatOpen = state.classmateChatOpen;
    const isCurrent = () => state.user?.id === userId && generation === runtime.classmatesGeneration && state.page === "classmates"
      && !state.busy && chatId === state.activeClassmateId && chatOpen === state.classmateChatOpen;
    try {
      if (chatOpen && chatId) {
        const before = state.directMessages;
        const dm = await api(`/api/classmates/${chatId}/messages`);
        if (!isCurrent() || state.directMessages !== before || classmatePendingMessages.has(JSON.stringify([userId, chatId]))) return;
        state.directMessages = dm.messages || [];
        state.directMessageReadIds = dm.readMessageIds || [];
      } else {
        const classmates = await features.classmatesPage.readClassmateDirectory();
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
        runtime.classmatesSyncQueued = true;
        features.coreRender.render();
      }
    } finally {
      runtime.classmatesSyncing = false;
      if (runtime.classmatesSyncQueued) {
        runtime.classmatesSyncQueued = false;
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
      template.innerHTML = features.classmatesPage.classmatesPage(); features.scheduleDaily.syncDailyEntries(template.content);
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
    template.innerHTML = features.classmatesPage.classmatesPage(); features.scheduleDaily.syncDailyEntries(template.content);
    const selectors = state.classmateChatOpen ? [".dm-header", ".dm-file-queue"] : [".friend-list", ".request-box"];
    for (const selector of selectors) {
      const current = root.querySelector(selector);
      const next = template.content.querySelector(selector);
      if (current.innerHTML === next.innerHTML) continue;
      if (selector === ".request-box") next.open = current.open;
      current.replaceWith(next);
    }
    features.classmatesPage.updateClassmateMutationButtons();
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

  return {
    acknowledgeClassmateRead, startClassmatesLive, stopClassmatesLive, syncClassmatesLive,
    updateClassmatesLiveView
  };
};
