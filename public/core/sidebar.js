"use strict";

window.StudyBridgeModules.coreSidebar = function ({
  brandMarkHtml, canAccessAdminConsole, dailyChecklist, esc, features, isAdmin, pageLabels, profile,
  profileSbId, state, storageView, ui, usageView
}) {
  function sidebarHtml(mobileOnly = false) {
    const p = profile();
    const navOrder = ["community", "classmates", "schedule", "study", "grades", "tools", "email"];
    const userNav = navOrder.map((page) => navButton(page)).join("");
    const devSwitch = canAccessAdminConsole()
      ? ui.html`<div class="mode-switch">
          <button class="${state.mode === "student" ? "active" : ""}" data-action="mode-student">用户端</button>
          <button class="${state.mode === "admin" ? "active" : ""}" data-action="mode-admin">${ui.text(isAdmin() ? "开发者端" : "Co-admin 工作台")}</button>
        </div>`
      : "";
    return ui.html`
      <aside class="sidebar${mobileOnly ? " mobile-chat-menu" : ""}" data-sidebar-context="${esc(`${state.user.id}:${state.mode}`)}" data-sidebar-page="${esc(state.page)}" data-study-directory="${state.mode === "student" && state.page === "study" && !state.studyMainMenu}">
        <header class="mobile-study-bar"><button type="button" data-mobile-action="menu">‹ 主菜单</button><strong>课程与聊天</strong><button type="button" data-mobile-action="close-panel">返回学习</button></header>
        <header class="side-head">
          <div class="brand-mark">${brandMarkHtml()}</div>
          <div><strong>StudyBridge</strong><span>${esc(state.user.name)} | ${esc(state.user.email)}</span></div>
          ${state.mode === "student" ? dailyChecklist.entry() : ""}
          <button data-action="settings" aria-haspopup="dialog" title="Settings">设置</button>
        </header>
        ${state.mode === "student" && state.page === "study" ? ui.html`<button type="button" class="study-directory-back" data-action="show-main-menu">‹ 主菜单</button>` : ""}
        ${state.mode === "student" ? `
          <button class="profile-card ${state.page === "profile" ? "active" : ""}" data-page="profile">
            <div class="cover" style="${p.backgroundUrl ? `background-image:url('${esc(p.backgroundUrl)}')` : ""}">
              ${features.accountProfile.profileAvatarHtml(p)}
            </div>
            <div class="profile-card-info">
              <h3>${esc(state.user.name)}</h3>
              <p>${esc([p.school, p.major].filter(Boolean).join(" · ") || ui.text("完善学校和专业"))}</p>
              <span class="membership-badge" data-current-membership data-membership="${esc(state.user.membershipTier || "standard")}">${ui.membershipLabel(state.user.membershipTier)}</span>
              <strong>SB ID: ${esc(profileSbId() || ui.text("未设置"))}</strong>
            </div>
            <span class="profile-card-arrow" aria-hidden="true">↗</span>
          </button>
          ${ui.isAdminRole(state.user.role) ? "" : ui.html`<button type="button" class="plans-entry" data-action="plus-plans"><strong>${ui.text("StudyBridge 会员")}</strong><span>${ui.text("查看套餐")} ›</span></button>`}
          ${usageView.disclosureHtml()}
          ${storageView?.button() || ""}
          <nav class="side-nav">${userNav}</nav>
        ` : ""}
        ${ui.selector()}
        ${state.mode === "student" ? ui.html`<button type="button" class="feedback-link" data-action="open-feedback">反馈问题</button>` : ""}
        ${devSwitch}
        ${state.mode === "admin" && isAdmin() ? features.adminDashboard.adminDirectory() : state.page === "study" ? features.studyMaterials.studySidebarHtml() : ""}
      </aside>
    `;
  }

  // Keep the main icons self-contained: external <use> references can briefly
  // lose their painted SVG instance when route renders replace the sidebar.
  // Match the existing Lucide-derived symbols; retain the sprite for old clients.
  const navIconPaths = Object.freeze({
    community: '<path d="M21 15a2 2 0 0 1-2 2H7l-5 4V5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2z"/><path d="M7 7h10M7 11h6"/>',
    classmates: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
    schedule: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h2M14 14h2"/>',
    study: '<path d="M12 7v14M3 3h3a6 6 0 0 1 6 3 6 6 0 0 1 6-3h3v16h-3a6 6 0 0 0-6 2 6 6 0 0 0-6-2H3z"/>',
    grades: '<path d="M4 20h16M7 16v-5M12 16V5M17 16V8"/>',
    tools: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M17.5 14v7"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'
  });

  function scheduleSubtitle(fallback) {
    const due = features.scheduleItems.nextDue();
    return due ? ui.message`${due.title} · 还有 ${features.coreText.dueText(due.startsAt)}` : ui.text(fallback);
  }

  function navButton(page) {
    const [, title, sub] = pageLabels[page];
    const active = state.page === page ? "active" : "";
    return `
      <button class="nav-card ${active}" data-page="${page}" ${active ? 'aria-current="page"' : ""}>
        <span aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">${navIconPaths[page]}</svg></span>
        <b>${esc(ui.text(title))}${page === "classmates" ? features.classmatesBadges.classmateUnreadDot() : ""}</b>
        <small>${esc(page === "schedule" ? scheduleSubtitle(sub) : ui.text(sub))}</small>
      </button>
    `;
  }

  return {
    scheduleSubtitle, sidebarHtml
  };
};
