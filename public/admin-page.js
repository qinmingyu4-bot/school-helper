(function (root, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else root.StudyBridgeAdminPage = create;
})(globalThis, function createAdminPage(deps) {
  "use strict";
  const {
    ui, state, esc, pageHeader, isAdmin, formatDate, userActivity, adminUsage,
    feedbackView, releaseQueueHtml, VERSION
  } = deps;

  const adminRoleLabel = (role) => ui.text(role === "admin" ? "管理员" : role === "co-admin" ? "Co-admin" : "用户");

  const managedLevel = user => user.role === "co-admin" ? "co-admin" : user.membershipTier;
  function adminMembershipCount(users) {
    const counts = { standard: 0, plus: 0, pro: 0 };
    for (const user of users) counts[user.membershipTier]++;
    return ui.message`共 ${users.length} 人 · 普通 ${counts.standard} · Plus ${counts.plus} · Pro ${counts.pro}`;
  }

  function userLevelControl(user) {
    if (user.role === "admin") return "";
    if (state.admin?.accountManagementUrl) {
      return ui.html`<a href="${esc(state.admin.accountManagementUrl)}">${ui.text("前往主站管理用户身份")}</a>`;
    }
    const current = managedLevel(user);
    const levels = [["standard", "普通用户"], ["plus", "Plus 用户"], ["pro", "Pro 用户"], ["co-admin", "Co-admin"]];
    return ui.html`<label class="admin-role-field">${ui.text("用户身份")}<select data-user-level data-current="${current}" aria-label="${ui.text("用户身份")} · ${esc(user.email)}">
      ${levels.map(([value, label]) => `<option value="${value}" ${current === value ? "selected" : ""}>${ui.text(label)}</option>`).join("")}
      </select></label><button type="button" data-action="set-user-membership" data-id="${esc(user.id)}" disabled>${ui.text("保存身份")}</button>`;
  }

  function adminInvitesHtml(overview, creator) {
    const invites = overview?.invites || [];
    const quota = overview?.quota;
    const disabled = !creator && (!quota || quota.remaining === 0);
    return ui.html`
        <article class="admin-section" aria-labelledby="adminInvitesTitle">
          <div class="section-title"><h2 id="adminInvitesTitle">${ui.text(creator ? "邀请码" : "我生成的邀请码")}</h2><small>共 ${invites.length} 个</small></div>
          ${!creator && quota ? ui.html`<p class="muted">${ui.message`本月剩余 ${quota.remaining} / ${quota.limit} 个 Plus 名额`} · ${esc(quota.month)} <button type="button" data-action="refresh-plus-grants">刷新</button></p>` : ""}
          ${overview?.mainGrantUrl ? ui.html`<a href="${esc(overview.mainGrantUrl)}">前往主站发放 Plus 名额</a>` : ui.html`
          <div class="admin-invite-form${creator ? "" : " is-plus-only"}">
            <label class="admin-invite-label" for="inviteLabel">备注<input id="inviteLabel" maxlength="80" placeholder="例如 Kevin / ECO101 小组"></label>
            ${creator ? ui.html`<label for="inviteRole">权限角色<select id="inviteRole"><option value="student">Plus 用户</option><option value="co-admin">Co-admin（同时为 Plus）</option></select></label>` : ""}
            <button type="button" class="primary" data-action="${creator ? "generate-invite" : "coadmin-invite"}" ${disabled ? "disabled" : ""}>生成邀请码</button>
          </div>
          ${creator ? "" : ui.html`<div class="admin-invite-form is-plus-only">
            <label for="coAdminPlusEmail">已注册账号的邮箱<input id="coAdminPlusEmail" type="email" maxlength="254" autocomplete="off"></label>
            <button type="button" data-action="coadmin-upgrade" ${disabled ? "disabled" : ""}>升级为 Plus</button>
          </div>`}`}
          <div class="admin-list">${invites.length ? invites.map((invite) => ui.html`<div class="invite-row">
            <div class="admin-record-details"><b class="admin-invite-code">${esc(invite.code)}</b><div class="admin-record-meta">${creator ? `<span>${adminRoleLabel(invite.role)}</span>` : ""}<span>注册为 Plus</span><span>仅限一次</span><span class="admin-invite-status ${invite.uses > 0 || !invite.active ? "is-disabled" : "is-active"}">${invite.uses > 0 ? ui.text("已使用") : invite.active ? ui.text("未使用") : ui.text("已停用")}</span></div>${invite.label ? `<p class="admin-record-note">${esc(invite.label)}</p>` : ""}</div>
            <div class="admin-row-actions"><button data-copy="${esc(invite.code)}" aria-label="复制邀请码 ${esc(invite.code)}">复制</button>${creator ? ui.html`<button data-action="toggle-invite" data-id="${esc(invite.id)}" data-active="${invite.active ? "false" : "true"}" ${invite.uses > 0 ? "disabled" : ""}>${invite.uses > 0 ? ui.text("已使用") : invite.active ? ui.text("停用") : ui.text("启用")}</button><button class="admin-delete-invite" data-action="delete-invite" data-id="${esc(invite.id)}" data-code="${esc(invite.code)}" aria-label="删除邀请码 ${esc(invite.code)}">删除</button>` : ""}</div>
          </div>`).join("") : ui.html`<p class="muted admin-empty">暂无邀请码。</p>`}</div>
        </article>
    `;
  }

  function adminPage() {
    const overview = state.admin;
    if (!isAdmin()) {
      return ui.html`
        ${pageHeader("", ui.text("Co-admin 工作台"), ui.text("生成邀请码或升级已注册用户，共用每月 3 个名额。每月 1 日按北京时间重置。"), false)}
        <section class="admin-management">${adminInvitesHtml(overview, false)}</section>
        ${releaseQueueHtml()}
      `;
    }
    const users = overview?.users || [];
    const manageUsersLink = ui.html`<a href="${esc(overview?.accountManagementUrl || "#adminUsersTitle")}">${ui.text(overview?.accountManagementUrl ? "前往主站管理用户身份" : "管理用户身份")}</a>`;
    return ui.html`
      ${pageHeader("CREATOR CONSOLE", ui.text("开发者端"), ui.text("查看使用情况，管理用户和邀请码。"), false, manageUsersLink)}
      ${releaseQueueHtml()}
      ${deps.storage?.adminHtml(overview?.storageReport) || ""}
      ${adminUsage.html()}
      ${feedbackView.html()}
      ${adminStatusHtml()}
      <section class="admin-management">
        <article class="admin-section" aria-labelledby="adminUsersTitle">
          <div class="section-title"><h2 id="adminUsersTitle" tabindex="-1">用户</h2><small data-membership-count>${adminMembershipCount(users)}</small></div>
          ${overview?.accountManagementUrl ? ui.html`<a href="${esc(overview.accountManagementUrl)}">${ui.text("前往主站管理用户身份")}</a>` : ""}
          <div class="admin-list">${users.length ? users.map((user) => ui.html`<div class="user-row" data-membership-user-row="${esc(user.id)}">
            <div class="admin-record-details"><b>${esc(user.name || user.email)}</b><p class="admin-record-note">${esc(user.email)}</p><div class="admin-record-meta"><span data-account-role>${adminRoleLabel(user.role)}</span><span class="membership-badge" data-membership="${esc(user.membershipTier)}">${ui.membershipLabel(user.membershipTier)}</span>${user.inviteCode ? ui.html`<span>邀请码 <span class="admin-invite-code">${esc(user.inviteCode)}</span></span>` : ""}</div><p class="admin-record-note">最近在线：<time data-last-seen-user="${esc(user.id)}" ${user.lastSeenAt ? `datetime="${esc(user.lastSeenAt)}" title="${esc(new Date(user.lastSeenAt).toLocaleString())}"` : ""}>${userActivity.relativeTime(user.lastSeenAt)}</time></p></div>
            <div class="admin-user-controls"><dl class="admin-user-stats"><div><dt>课程</dt><dd>${user.stats?.courses || 0}</dd></div><div><dt>文档</dt><dd>${user.stats?.documents || 0}</dd></div><div><dt>聊天</dt><dd>${user.stats?.messages || 0}</dd></div></dl><div class="admin-user-actions">${userLevelControl(user)}${adminUsage.buttonHtml(user.id)}</div><span class="admin-membership-status" role="status" aria-live="polite"></span></div>
            ${adminUsage.summaryHtml(user.id)}
          </div>`).join("") : ui.html`<p class="muted admin-empty">暂无用户。</p>`}</div>
        </article>
        ${adminInvitesHtml(overview, true)}
      </section>
      <section class="card"><h2>密码重置申请</h2>${(overview?.resetRequests || []).length ? overview.resetRequests.map((req) => ui.html`<div class="mini-row"><b>${esc(req.email)}</b><small>${esc(req.status)}</small><button data-action="reset-password" data-id="${esc(req.id)}">生成临时密码</button></div>`).join("") : ui.html`<p class="muted">还没有密码重置申请。</p>`}</section>
    `;
  }

  function adminStatusHtml() {
    const s = state.status;
    const cards = s ? [
      [ui.text("当前版本"), s.version?.app || VERSION, `Node ${s.version?.node || ""}`],
      [ui.text("最后部署时间"), formatDate(s.deploy?.lastCodeUpdateAt), ui.text("按服务器文件时间显示。")],
      [ui.text("数据库模式"), s.database?.mode || "local", s.database?.ready ? ui.text("数据库可读取。") : ui.text("需要检查数据库。")],
      [ui.text("普通任务模型"), s.ai?.simpleModel || ui.text("待检测"), ui.text("普通任务的模型配置。")],
      [ui.text("复杂任务模型"), s.ai?.complexModel || ui.text("待检测"), s.ai?.routing === "task-complexity" ? ui.text("复杂任务固定使用此模型。") : ui.message`复杂任务分流比例：${s.ai?.complexRoutePercent ?? 0}%。`],
      [ui.text("联网模型分流"), s.ai?.webSearchEnabled ? ui.text("沿用任务模型") : ui.text("联网已关闭"), ui.text("联网、兼容重试和回退均保留普通／复杂任务的模型选择。")],
      [ui.text("最近完成的 AI 请求"), s.ai?.lastRequest?.model || ui.text("暂无记录"), s.ai?.lastRequest ? `${s.ai.lastRequest.api} · ${formatDate(s.ai.lastRequest.completedAt)}` : ui.text("仅记录本次服务启动后的模型和接口，不记录问题内容。")],
      [ui.text("AI 连通检测"), s.ai?.configured === false ? ui.text("未配置") : s.ai?.ok == null ? ui.text("待检测") : s.ai.ok ? ui.text("正常") : ui.text("异常"), ui.message`仅检测普通任务模型。${s.ai?.detail || ui.text("等待检测。")}`],
      [ui.text("Google 登录"), s.google?.enabled ? ui.text("已配置") : ui.text("未配置"), ui.text("普通邮箱注册仍可用。")],
      [ui.text("邮箱验证码"), s.email?.verificationRequired ? ui.text("已启用") : ui.text("非必需"), s.email?.sendingConfigured ? ui.text("可发送邮件。") : ui.text("当前不强制邮箱发信。")],
      [ui.text("服务器自动同步"), s.autoSync?.configured ? ui.text("已检测到") : ui.text("未确认"), ui.text("用于从 GitHub 自动拉取更新。")],
      [ui.text("管理接口"), ui.text("正常"), ui.text("可以读取用户、邀请码和重置申请。")]
    ] : [[ui.text("系统可访问"), ui.text("待检测"), ui.text("点击检测读取真实状态。")]];
    return ui.html`
      <section class="card status-panel">
        <div class="section-title"><div><h2>系统状态</h2><small>${s ? ui.message`检测完成：${esc(formatDate(new Date()))}` : ui.text("还没有检测")}</small></div><button data-action="admin-refresh">检测</button></div>
        <div class="status-grid">${cards.map(([title, value, desc]) => `<div><span class="${value === ui.text("异常") ? "red" : value === ui.text("待检测") || value === ui.text("未配置") ? "orange" : "green"}"></span><b>${esc(title)}</b><strong>${esc(value || ui.text("暂未检测到"))}</strong><p>${esc(desc || "")}</p></div>`).join("")}</div>
      </section>
    `;
  }

  return { adminPage, adminRoleLabel, managedLevel, adminMembershipCount, userLevelControl, adminInvitesHtml };
});
