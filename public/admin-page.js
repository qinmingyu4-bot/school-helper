(function (root, create) {
  if (typeof module === "object" && module.exports) module.exports = create;
  else root.StudyBridgeAdminPage = create;
})(globalThis, function createAdminPage(deps) {
  "use strict";
  const {
    ui, state, esc, pageHeader, isAdmin, formatDate, userActivity, adminUsage,
    feedbackView, releaseQueueHtml, VERSION, adminMembershipPending, updateAdminMembershipLabels
  } = deps;

  const managedLevel = user => ui.isAdminRole(user.role) ? user.role : user.membershipTier;
  function adminMembershipCount(users) {
    const counts = { standard: 0, plus: 0, pro: 0, admin: 0, "co-admin": 0 };
    for (const user of users) counts[managedLevel(user)]++;
    return ui.message`共 ${users.length} 人 · 普通 ${counts.standard} · Plus ${counts.plus} · Pro ${counts.pro} · 管理员 ${counts.admin} · Co-admin ${counts["co-admin"]}`;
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

  function giftsHtml(data) {
    if (!data) return "";
    const { quota, history = [], mainGrantUrl } = data;
    if (mainGrantUrl) return ui.html`
      <section class="membership-gifts">
        <h2>赠送 Plus</h2>
        <p>名额和赠送记录由主站管理，测试服不会扣除名额。</p>
        <a class="gift-button" href="${esc(mainGrantUrl)}">前往主站赠送</a>
      </section>`;
    const disabled = quota?.remaining === 0 || !data.csrfToken;
    return ui.html`
      <section class="membership-gifts">
        <div class="gift-heading">
          <h2>赠送 Plus</h2>
          <button type="button" data-action="refresh-plus-grants">刷新</button>
        </div>
        ${quota ? ui.html`<p class="gift-quota">${ui.message`本月剩余 ${quota.remaining} / ${quota.limit} 个 Plus 名额`} <span>每月 1 日按北京时间重置</span></p>` : ""}
        <div class="gift-controls">
          <label>接收账号<input id="giftRecipient" required maxlength="254" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="邮箱或 SB ID" ${disabled ? "disabled" : ""}></label>
          <button type="button" class="gift-button" data-action="gift-plus" ${disabled ? "disabled" : ""}>赠送 Plus</button>
        </div>
        <p>${ui.text(quota?.remaining === 0 ? "本月已无可用名额。" : "仅限已注册的普通用户。SB ID 区分大小写。")}</p>
        <div class="gift-history">
          <h2>我的赠送记录</h2>
          ${history.length ? `<ul>${history.map(row => `<li><span>${esc(row.recipient || ui.text("历史赠送"))}</span><span>Plus</span><time datetime="${esc(row.at)}">${esc(formatDate(row.at))}</time></li>`).join("")}</ul>`
            : ui.html`<p>暂无赠送记录</p>`}
        </div>
      </section>`;
  }

  function adminPage() {
    const overview = state.admin;
    if (!isAdmin()) {
      if (deps.teamWorkspace) {
        const d = overview?.team;
        return pageHeader("", ui.text("Co-admin 工作台"), "", false) + deps.teamWorkspace.html(d,
          d?.rights.includes("invites") ? giftsHtml(overview) : "",
          d?.rights.includes("releases") ? releaseQueueHtml() : "");
      }
      return ui.html`
        ${pageHeader("", ui.text("Co-admin 工作台"), "", false)}
        <section class="admin-management">${giftsHtml(overview)}</section>
        ${releaseQueueHtml()}
      `;
    }
    const current = section();
    const title = sections.flatMap(group => group.items).find(([id]) => id === current)[1];
    const header = pageHeader("", ui.text(title), ui.text("开发者端"), false);
    const panels = {
      permissions: () => deps.teamWorkspace.html(overview?.team),
      team: () => deps.teamWorkspace.html(overview?.team),
      overview: () => audiencePanel(false),
      online: () => audiencePanel(true),
      usage: () => adminUsage.html("usage"),
      costs: () => adminUsage.html("costs"),
      users: () => usersHtml(overview),
      gifts: () => `<section class="admin-management">${giftsHtml(overview)}</section>`,
      resets: () => ui.html`
      <section class="card"><h2>密码重置申请</h2>${(overview?.resetRequests || []).length ? overview.resetRequests.map((req) => ui.html`<div class="mini-row"><b>${esc(req.email)}</b><small>${esc(req.status)}</small><button data-action="reset-password" data-id="${esc(req.id)}">生成临时密码</button></div>`).join("") : ui.html`<p class="muted">还没有密码重置申请。</p>`}</section>
      `,
      storage: () => deps.storage.adminHtml(overview?.storageReport),
      feedback: () => feedbackView.html(true),
      releases: releaseQueueHtml,
      monitor: () => deps.serverMonitor.html(),
      system: adminStatusHtml
    };
    return picker(title) + header + panels[current]();
  }

  const sections = [
    { name: "数据统计", items: [["overview", "用户概览"], ["online", "实时在线"], ["usage", "使用概况"], ["costs", "AI 成本"]] },
    { name: "账号管理", items: [["users", "用户管理"], ["permissions", "Co-admin 权限管理"], ["gifts", "会员赠送"], ["resets", "密码重置申请"], ["storage", "存储空间"]] },
    { name: "服务管理", items: [["feedback", "问题反馈"], ["team", "团队协作"], ["releases", "待发布更新"], ["monitor", "服务器监控"], ["system", "系统状态"]] }
  ];
  function section(id = state.adminSection) {
    if (id === "invites") return "gifts";
    return sections.some(group => group.items.some(([key]) => key === id)) ? id : "overview";
  }
  function directory() {
    if (!isAdmin()) return "";
    const current = section();
    return `<nav class="developer-nav" aria-label="${ui.text("开发者目录")}">${sections.map(group =>
      `<div><h2>${ui.text(group.name)}</h2>${group.items.map(([id, label]) =>
        `<a data-admin-section="${id}" href="/app?page=admin&amp;section=${id}" ${id === current ? 'aria-current="page"' : ""}>${ui.text(label)}</a>`).join("")}</div>`
    ).join("")}</nav>`;
  }
  function picker(title) {
    return `<div class="developer-mobile"><details id="developerDirectory">
      <summary class="developer-picker" aria-label="${ui.text("开发者目录")} · ${ui.text(title)}">${ui.text(title)}</summary>
      ${directory()}
    </details></div>`;
  }

  function audiencePanel(online) {
    return `<section class="audience" data-audience="${online ? "online" : "overview"}">
      <div class="audience-meta"><span data-audience-updated role="status">${ui.text("正在读取使用数据…")}</span>
      <button type="button" data-audience-refresh>${ui.text("刷新")}</button></div>
      <div data-audience-stats></div>
      ${online ? "" : `<div class="audience-header"><h2>${ui.text("每日新增用户")}</h2>
        <div class="audience-period">${[7, 30, 90].map(n =>
          `<button type="button" data-audience-days="${n}" aria-pressed="${n === 7}">${n}${ui.getLanguage() === "en" ? " days" : " 天"}</button>`).join("")}</div></div>
        <div data-audience-chart></div>`}
    </section>`;
  }

  function usersHtml(overview) {
    const users = overview?.users || [];
    return ui.html`
      <section class="admin-management">
        <article class="admin-section" aria-labelledby="adminUsersTitle">
          <div class="section-title"><h2 id="adminUsersTitle" tabindex="-1">用户</h2><small data-membership-count>${adminMembershipCount(users)}</small></div>
          ${overview?.accountManagementUrl ? ui.html`<a href="${esc(overview.accountManagementUrl)}">${ui.text("前往主站管理用户身份")}</a>` : ""}
          <div class="admin-list">${users.length ? users.map((user) => ui.html`<div class="user-row" data-membership-user-row="${esc(user.id)}">
            <div class="admin-record-details"><b>${esc(user.name || user.email)}</b><p class="admin-record-note">${esc(user.email)}</p><div class="admin-record-meta"><span class="membership-badge" data-membership="${esc(managedLevel(user))}">${ui.membershipLabel(managedLevel(user))}</span></div><p class="admin-record-note">最近在线：<time data-last-seen-user="${esc(user.id)}" ${user.lastSeenAt ? `datetime="${esc(user.lastSeenAt)}" title="${esc(new Date(user.lastSeenAt).toLocaleString())}"` : ""}>${userActivity.relativeTime(user.lastSeenAt)}</time></p></div>
            <div class="admin-user-controls"><dl class="admin-user-stats"><div><dt>课程</dt><dd>${user.stats?.courses || 0}</dd></div><div><dt>文档</dt><dd>${user.stats?.documents || 0}</dd></div><div><dt>聊天</dt><dd>${user.stats?.messages || 0}</dd></div></dl><div class="admin-user-actions">${userLevelControl(user)}${adminUsage.buttonHtml(user.id)}</div><span class="admin-membership-status" role="status" aria-live="polite"></span></div>
            ${adminUsage.summaryHtml(user.id)}
          </div>`).join("") : ui.html`<p class="muted admin-empty">暂无用户。</p>`}</div>
        </article>
      </section>
    `;
  }

  function adminStatusHtml() {
    const s = state.status;
    const pending = s?.database?.pendingFileCleanups;
    const cleanup = s?.database?.mode === "local" && Number.isSafeInteger(pending) && pending > 0
      ? " " + ui.text("待清理文件批次") + " " + pending : "";
    const cards = s ? [
      [ui.text("当前版本"), s.version?.app || VERSION, `Node ${s.version?.node || ""}`],
      [ui.text("最后部署时间"), formatDate(s.deploy?.lastCodeUpdateAt), ui.text("按服务器文件时间显示。")],
      [ui.text("数据库模式"), s.database?.mode || "local", (s.database?.ready ? ui.text("数据库可读取。") : ui.text("需要检查数据库。")) + cleanup],
      [ui.text("普通任务模型"), s.ai?.simpleModel || ui.text("待检测"), ui.text("普通任务的模型配置。")],
      [ui.text("复杂任务模型"), s.ai?.complexModel || ui.text("待检测"), s.ai?.routing === "task-complexity" ? ui.text("复杂任务固定使用此模型。") : ui.message`复杂任务分流比例：${s.ai?.complexRoutePercent ?? 0}%。`],
      [ui.text("联网模型分流"), s.ai?.webSearchEnabled ? ui.text("沿用任务模型") : ui.text("联网已关闭"), ui.text("联网、兼容重试和回退均保留普通／复杂任务的模型选择。")],
      [ui.text("最近完成的 AI 请求"), s.ai?.lastRequest?.model || ui.text("暂无记录"), s.ai?.lastRequest ? `${s.ai.lastRequest.api} · ${formatDate(s.ai.lastRequest.completedAt)}` : ui.text("仅记录本次服务启动后的模型和接口，不记录问题内容。")],
      [ui.text("AI 连通检测"), s.ai?.configured === false ? ui.text("未配置") : s.ai?.ok == null ? ui.text("待检测") : s.ai.ok ? ui.text("正常") : ui.text("异常"), ui.message`仅检测普通任务模型。${s.ai?.detail || ui.text("等待检测。")}`],
      [ui.text("Google 登录"), s.google?.enabled ? ui.text("已配置") : ui.text("未配置"), ui.text("普通邮箱注册仍可用。")],
      [ui.text("邮箱验证码"), s.email?.verificationRequired ? ui.text("已启用") : ui.text("非必需"), s.email?.sendingConfigured ? ui.text("可发送邮件。") : ui.text("当前不强制邮箱发信。")],
      [ui.text("服务器自动同步"), s.autoSync?.configured ? ui.text("已检测到") : ui.text("未确认"), ui.text("用于从 GitHub 自动拉取更新。")],
      [ui.text("管理接口"), ui.text("正常"), ui.text("可以读取用户和重置申请。")]
    ] : [[ui.text("系统可访问"), ui.text("待检测"), ui.text("点击检测读取真实状态。")]];
    return ui.html`
      <section class="card status-panel">
        <div class="section-title"><div><h2>系统状态</h2><small>${s ? ui.message`检测完成：${esc(formatDate(new Date()))}` : ui.text("还没有检测")}</small></div><button data-action="admin-refresh">检测</button></div>
        <div class="status-grid">${cards.map(([title, value, desc]) => `<div><span class="${value === ui.text("异常") ? "red" : value === ui.text("待检测") || value === ui.text("未配置") ? "orange" : "green"}"></span><b>${esc(title)}</b><strong>${esc(value || ui.text("暂未检测到"))}</strong><p>${esc(desc || "")}</p></div>`).join("")}</div>
      </section>
    `;
  }

  // A capability can change while a confirmation or request is in flight.
  // Never display a temporary password outside the visit that requested it.
  function adminVisit(role) {
    const visit = deps.getVisit(), actorId = state.user?.id, overview = state.admin;
    return () => actorId && state.user?.id === actorId && state.user.role === role &&
      state.mode === "admin" && state.page === "admin" && state.admin === overview && visit === deps.getVisit();
  }

  function creatorAction(run) {
    return async button => {
      const current = adminVisit("admin"), actorId = state.user?.id;
      if (button.disabled || !current()) return;
      button.disabled = true;
      try {
        await run(button.dataset, actorId, current);
      } catch (error) {
        if (current()) throw error;
      } finally {
        button.disabled = false;
      }
    };
  }

  const storageAction = creatorAction(async (data, actorId, current) => {
    if (!state.admin) return;
    if (data.action === "grant-storage") {
      await deps.api("/api/admin/users/" + encodeURIComponent(data.userId) + "/storage/grant", {
        method: "POST", headers: { "x-csrf-token": state.admin.membershipCsrfToken },
        body: { actorId, requestId: data.requestId }
      });
      if (!current()) return;
    }
    const report = await deps.api("/api/admin/storage");
    if (!current()) return;
    state.admin.storageReport = report;
    if (data.action === "grant-storage") deps.setToast(ui.text("额外空间已开通。"));
    deps.render();
  });

  // A poll issued before a membership write must not restore its old level.
  let membershipRead = 0, refreshing = false;
  async function refreshAdminMembership(conflict = false) {
    const current = adminVisit("admin");
    if (!current() || !state.admin || (!conflict && (refreshing || adminMembershipPending.size))) return;
    const read = ++membershipRead;
    refreshing = true;
    try {
      const overview = await deps.api("/api/admin/overview");
      if (current() && read === membershipRead) deps.mergeAdminMembership(overview);
    } catch { /* Keep the last confirmed state and allow a manual retry. */ }
    finally { refreshing = false; }
  }

  async function changeMembership(button) {
    const current = adminVisit("admin");
    if (!current() || !state.admin?.users || state.admin.accountManagementUrl || button.disabled) return;
    const userId = button.dataset.id, actorId = state.user.id;
    const target = state.admin.users.find(user => user.id === userId);
    if (!target || target.role === "admin" || adminMembershipPending.has(userId)) return;
    const row = button.closest("[data-membership-user-row]");
    const status = row?.querySelector(".admin-membership-status"), select = row?.querySelector("[data-user-level]");
    if (!status || !select || select.dataset.current !== managedLevel(target)) return;
    const accessLevel = select.value, expectedLevel = select.dataset.current;
    adminMembershipPending.add(userId); select.disabled = true; button.disabled = true; status.classList.remove("is-error"); status.textContent = ui.text("正在更新…");
    try {
      const result = await deps.api(`/api/admin/users/${encodeURIComponent(userId)}/membership`, { method: "PATCH",
        headers: { "x-csrf-token": state.admin.membershipCsrfToken }, body: { actorId, accessLevel, expectedLevel } });
      if (!current()) return;
      ++membershipRead;
      Object.assign(target, { membershipTier: result.user.membershipTier, role: result.user.role });
      if (userId === actorId) deps.applyMembership(result.user.membershipTier);
      status.textContent = ui.text("身份已更新");
    } catch (error) {
      if (!current()) return;
      status.classList.add("is-error"); status.textContent = error.message || ui.text("更新失败，请重试。");
      if (error.status === 409) {
        await refreshAdminMembership(true);
      }
    } finally {
      adminMembershipPending.delete(userId); if (button.isConnected) button.disabled = false;
      if (current()) updateAdminMembershipLabels();
    }
  }

  async function grantPlus(button) {
    const role = state.user?.role, actorId = state.user?.id, data = state.admin;
    const current = adminVisit(role);
    if (!current() || !["admin","co-admin"].includes(role) || !data || data.actorId !== actorId ||
        data.mainGrantUrl || !data.csrfToken || data.submitting || button.disabled ||
        (role === "co-admin" && !data.quota?.remaining)) return;
    const input = deps.$("giftRecipient");
    const identifier = input.value.trim();
    if (!identifier) { input.value = ""; input.reportValidity(); return; }
    const month = data.quota?.month;
    const intent = JSON.stringify([identifier, month]);
    data.submitting = true;
    button.disabled = true;
    try {
      if (!await deps.confirmGift(identifier, !!data.quota) || !current()) return;
      if (data.retry?.intent !== intent) data.retry = { intent, requestId: crypto.randomUUID() };
      const result = await deps.api("/api/admin/membership-gifts", {
        method: "POST", headers: { "x-csrf-token": data.csrfToken },
        body: { actorId, month, requestId: data.retry.requestId, identifier }
      });
      if (!current()) return;
      data.quota = result.quota;
      data.history = result.history;
      data.retry = null;
      deps.setToast(ui.text(result.changed ? "已赠送 Plus。" : "该用户已是 Plus，本次未占用名额。"));
      deps.render();
      const receipt = deps.root.querySelector(".toast");
      if (receipt) {
        receipt.classList.add("gift-receipt");
        receipt.setAttribute("role", "status");
      }
    } catch (error) {
      if (!current()) return;
      if ([403,409].includes(error.status)) {
        deps.setToast(error.message);
        await deps.loadPage("admin");
      } else {
        // Preserve the typed identifier and request key for a safe retry.
        deps.setToast(error.message);
        deps.root.querySelector(".toast")?.remove();
        deps.root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(error.message)}</div>`);
      }
    } finally { data.submitting = false; button.disabled = false; }
  }

  const adminActions = {
    "set-user-membership": changeMembership,
    "refresh-plus-grants": async () => {
      if (adminVisit(state.user?.role)() && !state.admin?.submitting) await deps.loadPage("admin");
    },
    "gift-plus": grantPlus,
    "grant-storage": storageAction,
    "refresh-admin-storage": storageAction,
    "admin-refresh": creatorAction(async (_data, _actor, current) => {
      const status = await deps.api("/api/admin/system-status?probe=1");
      if (!current()) return;
      state.status = status;
      await deps.loadPage("admin", { adminStatus: status });
    }),
    "reset-password": creatorAction(async ({ id }, actorId, current) => {
      const data = await deps.api("/api/admin/password-resets/" + encodeURIComponent(id), { method: "POST", body: { actorId } });
      if (!current()) return;
      deps.alert(ui.message`临时密码：${data.temporaryPassword || data.password || ui.text("请查看返回结果")}`);
      await deps.loadPage("admin");
    })
  };

  return { adminPage, directory, section, adminActions, refreshAdminMembership, managedLevel, adminMembershipCount, userLevelControl, giftsHtml };
});
