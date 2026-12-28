"use strict";

window.StudyBridgeModules.classmatesBadges = function ({
  classmateNotifications, esc, mobileNavigation, root, state, ui
}) {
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

  return {
    classmateUnreadDot, isClassmateChatVisible, showClassmateMessageToast, updateClassmateUnreadDots
  };
};
