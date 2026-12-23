"use strict";

window.StudyBridgeModules.adminActions = function ({
  $, adminMembershipPending, api, esc, features, isAdmin, loadPage, onAction, root, setToast, state, ui
}) {
  onAction(["refresh-admin-storage", "grant-storage"], async (button, action) => {
    if (!isAdmin() || !state.admin) return;
    const actorId = state.user.id;
    button.disabled = true;
    try {
      if (action === "grant-storage") {
        await api("/api/admin/users/" + encodeURIComponent(button.dataset.userId) + "/storage/grant", {
          method: "POST", headers: { "x-csrf-token": state.admin.membershipCsrfToken },
          body: { actorId, requestId: button.dataset.requestId }
        });
      }
      const report = await api("/api/admin/storage");
      if (state.user?.id === actorId && state.page === "admin" && isAdmin()) {
        state.admin.storageReport = report;
        if (action === "grant-storage") setToast(ui.text("额外空间已开通。"));
        features.coreRender.render();
      }
    } finally { button.disabled = false; }
    return;
  });

  onAction("user-usage", async (button) => {
    features.adminDashboard.adminUsage.toggle(button.dataset.id); return;
  });

  onAction("refresh-release-queue", async (button) => {
    return features.adminReleases.refreshReleaseQueue();
  });

  onAction("toggle-hidden-releases", async (button) => {
    return features.adminReleases.toggleHiddenReleases();
  });

  onAction("set-release-visibility", async (button) => {
    return features.adminReleases.saveReleaseMark(button.dataset.releaseVisibility, "hidden", !features.adminReleases.releaseQueueView.showHidden);
  });

  onAction("admin-refresh", async (button) => {
    state.status = await api("/api/admin/system-status?probe=1");
    await loadPage("admin");
    return;
  });

  onAction("set-user-membership", async (button) => {
    const userId = button.dataset.id, actorId = state.user.id;
    if (adminMembershipPending.has(userId)) return;
    const row = button.closest("[data-membership-user-row]"), status = row.querySelector(".admin-membership-status");
    const select = row.querySelector("[data-user-level]");
    const accessLevel = select.value, expectedLevel = select.dataset.current;
    adminMembershipPending.add(userId); select.disabled = true; button.disabled = true; status.classList.remove("is-error"); status.textContent = ui.text("正在更新…");
    try {
      const result = await api(`/api/admin/users/${encodeURIComponent(userId)}/membership`, { method: "PATCH",
        headers: { "x-csrf-token": state.admin.membershipCsrfToken }, body: { actorId, accessLevel, expectedLevel } });
      if (state.user?.id !== actorId) return;
      const target = state.admin?.users.find(user => user.id === userId);
      if (target) Object.assign(target, { membershipTier: result.user.membershipTier, role: result.user.role });
      if (userId === actorId) features.adminActivity.applyMembership(result.user.membershipTier);
      features.adminActivity.updateAdminMembershipLabels(); status.textContent = ui.text("身份已更新");
    } catch (error) {
      if (state.user?.id !== actorId) return;
      status.classList.add("is-error"); status.textContent = error.message || ui.text("更新失败，请重试。");
      if (error.status === 409) {
        try {
          const overview = await api("/api/admin/overview");
          if (state.user?.id === actorId && state.page === "admin") features.adminActivity.mergeAdminMembership(overview);
        } catch { /* Keep the explicit error and allow a manual refresh. */ }
      }
    } finally {
      adminMembershipPending.delete(userId); if (button.isConnected) button.disabled = false;
      if (state.user?.id === actorId) features.adminActivity.updateAdminMembershipLabels();
    }
    return;
  });

  onAction("refresh-plus-grants", async (button) => {
    await loadPage("admin"); return;
  });

  onAction(["coadmin-invite", "coadmin-upgrade"], async (button, action) => {
    const overview = state.admin, actorId = state.user?.id;
    if (state.user?.role !== "co-admin" || overview?.actorId !== actorId || !overview.quota || overview.submitting) return;
    const upgrade = action === "coadmin-upgrade", input = $(upgrade ? "coAdminPlusEmail" : "inviteLabel");
    if (upgrade && (!input.value.trim() || !input.validity.valid)) {
      input.required = true; input.reportValidity(); return;
    }
    const value = input.value.trim(), intent = JSON.stringify([action, value, overview.quota.month]);
    if (overview.retry?.intent !== intent) overview.retry = { intent, requestId: crypto.randomUUID() };
    overview.submitting = true;
    button.disabled = true;
    try {
      const result = await api(upgrade ? "/api/admin/plus-grants" : "/api/admin/invites", {
        method: "POST", headers: { "x-csrf-token": overview.csrfToken },
        body: { actorId, month: overview.quota.month, requestId: overview.retry.requestId, ...(upgrade ? { email: value } : { label: value }) }
      });
      if (state.user?.id !== actorId || state.page !== "admin" || state.admin !== overview) return;
      overview.quota = result.quota;
      overview.retry = null;
      if (result.invite && !overview.invites.some(i => i.id === result.invite.id)) overview.invites.unshift(result.invite);
      setToast(ui.text(upgrade ? (result.changed ? "已升级为 Plus。" : "该用户已是 Plus，本次未占用名额。") : "Plus 邀请码已生成。"));
      features.coreRender.render();
    } catch (error) {
      if (state.user?.id !== actorId || state.page !== "admin" || state.admin !== overview) return;
      if (error.status === 409) await loadPage("admin");
      if (state.user?.id === actorId && state.page === "admin") {
        setToast(error.message);
        // Keep the email or invitation label and the retry key after an uncertain response.
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(error.message)}</div>`);
      }
    } finally { overview.submitting = false; button.disabled = false; }
    return;
  });

  onAction("generate-invite", async (button) => {
    if (!isAdmin() || button.disabled) return;
    const actorId = state.user.id;
    button.disabled = true;
    try {
      await api("/api/admin/invites", { method: "POST", body: {
        label: $("inviteLabel")?.value || "", role: $("inviteRole")?.value || "student", actorId
      } });
      if (state.user?.id === actorId && state.mode === "admin") await loadPage("admin");
    } finally { button.disabled = false; }
    return;
  });

  onAction("toggle-invite", async (button) => {
    await api(`/api/admin/invites/${button.dataset.id}`, { method: "PATCH", body: { active: button.dataset.active === "true" } });
    await loadPage("admin");
    return;
  });

  onAction("delete-invite", async (button) => {
    if (!await features.adminDashboard.confirmInviteDeletion(button.dataset.code)) return;
    button.disabled = true;
    try {
      await api(`/api/admin/invites/${button.dataset.id}`, { method: "DELETE" });
      setToast(ui.text("邀请码已删除。"));
      await loadPage("admin");
    } finally {
      button.disabled = false;
    }
    return;
  });

  onAction("reset-password", async (button) => {
    const data = await api(`/api/admin/password-resets/${button.dataset.id}`, { method: "POST" });
    alert(ui.message`临时密码：${data.temporaryPassword || data.password || ui.text("请查看返回结果")}`);
    await loadPage("admin");
    return;
  });
};
