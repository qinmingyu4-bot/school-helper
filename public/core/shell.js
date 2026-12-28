"use strict";

window.StudyBridgeModules.coreShell = function ({
  canAccessAdminConsole, chatSpaces, classmateNotifications, dailyChecklist, esc, features, isAdmin,
  isGeneralChat, pageLabels, state, ui
}) {
  function shellHtml(content) {
    const fullChat = state.mode !== "admin" && state.page === "classmates" && state.classmateChatOpen;
    const admin = state.mode === "admin";
    return ui.html`
      <div class="app-shell${fullChat ? " classmate-chat-shell" : ""}${admin ? " admin-shell" : ""}">
        ${features.coreSidebar.sidebarHtml(fullChat)}
        <main class="workspace${state.mode !== "admin" && state.page === "study" ? " study-workspace" : state.page === "grades" ? " grades-workspace" : ""}${state.mode !== "admin" && state.page === "classmates" ? " classmates-workspace" : ""}${fullChat ? " classmate-chat-workspace" : ""}${admin ? " admin-workspace" : ""}" id="workspace" data-course-id="${esc(state.activeCourseId)}" data-conversation-id="${esc(state.activeConversationId)}">
          <header class="mobile-page-bar">${!admin && state.page === "study" ? ui.html`<button type="button" data-mobile-action="study-panel" aria-expanded="false">‹ 课程与聊天</button><strong>学习</strong>${dailyChecklist.entry(isGeneralChat() ? chatSpaces.general.id : state.activeCourseId, { study: true })}` : `<button type="button" data-mobile-action="menu" aria-label="${esc(ui.text(classmateNotifications.hasUnread() ? "返回主菜单，有同学未读消息" : "返回主菜单"))}">${esc(ui.text("‹ 主菜单"))}${features.classmatesBadges.classmateUnreadDot()}</button><strong>${esc(ui.text(admin && !isAdmin() ? "Co-admin 工作台" : pageLabels[state.page]?.[1] || "StudyBridge"))}</strong>${admin || (state.page === "schedule" && state.dailyView === "today") ? "<span></span>" : headerDailyEntry()}`}</header>
          ${content}
        </main>
      </div>
    `;
  }

  function headerDailyEntry() {
    return dailyChecklist.entry("", { study: state.page !== "schedule" });
  }

  function pageHeader(kicker, title, subtitle, back = true, action = "") {
    return `
      <header class="page-header">
        <div><h1 title="${esc(subtitle || title)}" aria-describedby="pageDescription">${esc(title)}</h1><p id="pageDescription">${esc(subtitle)}</p></div>
        ${action}
        ${back && state.page !== "study" ? ui.html`<button data-page="study">返回学习</button>` : ""}
        ${state.mode === "student" ? headerDailyEntry() : ""}
      </header>
    `;
  }

  function routeHtml() {
    if (!state.user) return features.accountAuth.authHtml(state.authMode);
    if (state.mode === "admin" && canAccessAdminConsole()) return shellHtml(features.adminDashboard.adminPage());
    const pages = {
      menu: () => ui.html`<header class="page-header"><h1>主导航</h1>${headerDailyEntry()}</header>`,
      study: features.studyWorkspace.studyPage,
      grades: () => `<div id="grade-module" data-user-id="${esc(state.user.id)}" aria-label="${esc(ui.text("成绩规划"))}">${headerDailyEntry()}</div>`,
      community: features.communityFeed.communityPage,
      classmates: features.classmatesPage.classmatesPage,
      schedule: features.schedulePage.schedulePage,
      tools: features.toolsWorkspace.toolsPage,
      email: features.mailboxPage.emailPage,
      profile: features.accountProfile.profilePage
    };
    return shellHtml((pages[state.page] || features.studyWorkspace.studyPage)());
  }

  return {
    headerDailyEntry, pageHeader, routeHtml, shellHtml
  };
};
