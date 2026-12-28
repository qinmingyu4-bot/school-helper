"use strict";

window.StudyBridgeModules.adminReleases = function ({
  $, api, canAccessAdminConsole, esc, features, runtime, state, ui
}) {

  function releaseQueueHtml() {
    const view = runtime.releaseQueueView.owner === state.user?.id ? runtime.releaseQueueView : {};
    const data = state.admin?.team && !state.admin.team.rights.includes("accept") && view.report
      ? { ...view.report, readOnly: true } : view.report;
    const en = ui.getLanguage() === "en", lang = en ? 1 : 0;
    const status = view.error === "hidden" ? ui.text("隐藏状态未确认，请重新核对。")
      : view.error ? ui.text("验收标记未确认，请重新核对。")
      : view.saving === "hidden" ? ui.text("正在保存隐藏状态…")
      : view.saving ? ui.text("正在保存验收标记…")
      : data?.unavailable === "production" ? ui.text("暂时无法核对正式服版本。")
      : data?.unavailable === "beta" ? ui.text("暂时无法读取测试服清单。")
      : data?.unavailable ? ui.text("暂时无法读取发布状态。")
      : data ? ui.message`已核对正式版 ${data.version} · ${features.coreText.formatDate(data.checkedAt)}` : ui.text("正在核对发布状态…");
    const pending = data?.pending;
    const hidden = pending?.filter(row => row.hidden) || [];
    const visible = pending?.filter(row => !row.hidden) || [];
    const showHidden = Boolean(view.showHidden);
    const rows = showHidden ? hidden : visible;
    const canHide = pending?.every(row => typeof row.hidden === "boolean");
    const disabled = view.loading || view.saving || view.error ? "disabled" : "";
    const visibilityLabel = ui.text(showHidden ? "恢复到待发布" : "隐藏");
    const empty = ui.text(showHidden ? "暂无已隐藏的更新。" : hidden.length ? "当前列表没有待发布更新。" : "测试服中的更新均已发布。");
    return ui.html`<section class="admin-management release-queue" id="adminReleaseQueue" aria-labelledby="releaseQueueTitle">
      <div class="admin-section">
        <div class="section-title"><div><h2 id="releaseQueueTitle">${esc(ui.text("待发布更新"))} ${pending ? `<small>(${visible.length})</small>` : ""}</h2>
        <small role="status">${esc(status)}</small></div><div class="release-queue-controls">
          ${canHide ? ui.html`<button type="button" data-action="toggle-hidden-releases" aria-pressed="${showHidden}" aria-controls="releaseQueueItems">已隐藏 <span>(${hidden.length})</span></button>` : ""}
          <button type="button" data-action="refresh-release-queue" ${view.loading || view.saving ? "disabled" : ""}>重新核对</button>
        </div></div>
        <div id="releaseQueueItems">
        ${rows.length ? `<ul class="release-list">${rows.map(row => ui.html`<li>
          <div class="admin-record-details"><b>${esc(row.title[lang])}</b><p class="admin-record-note">${esc(row.detail[lang])}</p>
          <div class="admin-record-meta"><span>${esc(row.area[lang])}</span>${row.commit ? `<a href="https://github.com/qinmingyu4-bot/school-helper/commit/${esc(row.commit)}" target="_blank" rel="noopener noreferrer">${esc(ui.text("提交"))} ${esc(row.commit.slice(0,7))}</a>` : ""}</div></div>
          <div class="release-timing"><span>${esc(ui.text("首次上测试服"))} <time datetime="${esc(row.betaDate)}">${esc(row.betaDate)}</time></span>
          <small>${esc(row.days === 0 ? ui.text("今天进入测试") : ui.message`已等待 ${row.days} 天`)}</small>
          <div class="release-row-actions"><label class="release-acceptance"><input type="checkbox" data-release-acceptance="${esc(row.id)}"
            aria-label="${esc(ui.text("已验收") + " · " + row.title[lang])}" ${row.accepted ? "checked" : ""}
            ${disabled}>${esc(ui.text("已验收"))}</label>
            ${canHide ? `<button type="button" data-action="set-release-visibility" data-release-visibility="${esc(row.id)}"
              aria-label="${esc(visibilityLabel + " · " + row.title[lang])}" ${disabled}>${esc(visibilityLabel)}</button>` : ""}
          </div></div>
        </li>`).join("")}</ul>` : pending ? `<p class="muted">${esc(empty)}</p>` : ""}
        </div>
      </div></section>`;
  }

  function paintReleaseQueue(view) {
    if (runtime.releaseQueueView !== view || state.user?.id !== view.owner || state.mode !== "admin") return;
    const panel = $("adminReleaseQueue");
    if (panel) panel.outerHTML = releaseQueueHtml();
  }

  const releaseHiddenTab = '[data-action="toggle-hidden-releases"]';
  const releaseRefreshButton = '[data-action="refresh-release-queue"]';
  const releaseRowControl = (attribute, id) => `[data-release-${attribute}="${CSS.escape(id)}"]`;

  function toggleHiddenReleases() {
    const view = runtime.releaseQueueView;
    view.showHidden = !view.showHidden;
    paintReleaseQueue(view);
    $("adminReleaseQueue")?.querySelector(releaseHiddenTab)?.focus({ preventScroll: true });
  }

  function saveReleaseAcceptance(input) {
    return saveReleaseMark(input.dataset.releaseAcceptance, "accepted", input.checked);
  }

  async function saveReleaseMark(id, field, value) {
    const view = { ...runtime.releaseQueueView };
    const pending = view.report?.pending;
    const row = pending?.find(item => item.id === id);
    if (!row || view.owner !== state.user?.id || view.saving || view.loading || view.error) return;
    const visibility = field === "hidden";
    const siblings = visibility ? pending.filter(item => Boolean(item.hidden) === Boolean(row.hidden)) : [];
    const index = siblings.indexOf(row);
    const next = siblings[index + 1] || siblings[index - 1];
    runtime.releaseQueueView = view;
    const previous = row[field];
    if (!visibility) row.accepted = value;
    view.saving = field;
    paintReleaseQueue(view);
    try {
      const result = await api("/api/admin/release-queue", {
        method: "PUT", headers: { "x-csrf-token": view.report.csrfToken },
        body: { id: row.id, revision: row.revision, [field]: value }
      });
      row[field] = result[field];
    } catch {
      row[field] = previous;
      view.error = field;
    } finally {
      view.saving = false;
      paintReleaseQueue(view);
      if (view === runtime.releaseQueueView && state.user?.id === view.owner && document.activeElement === document.body) {
        const selector = view.error ? releaseRefreshButton : visibility
          ? next ? releaseRowControl("visibility", next.id) : releaseHiddenTab
          : releaseRowControl("acceptance", row.id);
        $("adminReleaseQueue")?.querySelector(selector)?.focus({ preventScroll: true });
      }
    }
  }

  async function refreshReleaseQueue() {
    const owner = state.user?.id;
    if (!canAccessAdminConsole() || (runtime.releaseQueueView.owner === owner && (runtime.releaseQueueView.loading || runtime.releaseQueueView.saving))) return;
    const sameOwner = runtime.releaseQueueView.owner === owner;
    const view = { owner, loading: true, report: sameOwner ? runtime.releaseQueueView.report : null, showHidden: sameOwner && runtime.releaseQueueView.showHidden };
    runtime.releaseQueueView = view;
    paintReleaseQueue(view);
    try { view.report = await api("/api/admin/release-queue"); }
    catch { view.report = { unavailable: "request" }; }
    finally { view.loading = false; paintReleaseQueue(view); }
  }

  let releaseQueuePolling;
  async function syncVisibleReleaseQueue() {
    const panel = $("adminReleaseQueue");
    const view = runtime.releaseQueueView;
    if (document.hidden || !panel || state.mode !== "admin" || state.user?.id !== view.owner ||
        view.loading || view.saving || releaseQueuePolling === view) return;
    releaseQueuePolling = view;
    try {
      const report = await api("/api/admin/release-queue");
      if (runtime.releaseQueueView !== view || state.user?.id !== view.owner || panel !== $("adminReleaseQueue") || document.hidden) return;
      const snapshot = ({ version, pending, unavailable, csrfToken } = {}) => JSON.stringify([version, pending, unavailable, csrfToken]);
      if (!view.error && snapshot(report) === snapshot(view.report || undefined)) return;
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      // Keep keyboard position while applying changes from another reviewer.
      const controls = focused?.dataset;
      const selector = controls?.releaseAcceptance ? releaseRowControl("acceptance", controls.releaseAcceptance)
        : controls?.releaseVisibility ? releaseRowControl("visibility", controls.releaseVisibility)
        : controls?.action === "toggle-hidden-releases" ? releaseHiddenTab
        : controls?.action === "refresh-release-queue" ? releaseRefreshButton : "";
      if (focused && !selector) return;
      view.report = report;
      view.error = false;
      paintReleaseQueue(view);
      if (focused) {
        const nextPanel = $("adminReleaseQueue");
        (nextPanel?.querySelector(selector) || nextPanel?.querySelector(releaseHiddenTab) ||
          nextPanel?.querySelector(releaseRefreshButton))?.focus({ preventScroll: true });
      }
    } catch { /* Retain visible marks on a transient background failure. */ }
    finally { if (releaseQueuePolling === view) releaseQueuePolling = null; }
  }

  function confirmGift(identifier, limited) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "gift-dialog";
      dialog.setAttribute("aria-labelledby", "giftTitle");
      dialog.setAttribute("aria-describedby", "giftDescription");
      dialog.innerHTML = ui.html`<header class="dialog-heading"><h2 id="giftTitle">确认赠送 Plus？</h2><button type="button" data-dialog-cancel aria-label="关闭">×</button></header>
        <div class="dialog-body"><b>${esc(identifier)}</b><p id="giftDescription">${ui.text(limited ? "赠送成功后将使用 1 个本月名额。请核对接收账号。" : "该账号将升级为 Plus。请核对接收账号。")}</p></div>
        <form method="dialog" class="dialog-footer"><button value="cancel" autofocus>取消</button><button class="gift-button" value="gift">确认赠送</button></form>`;
      dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => dialog.close("cancel"));
      dialog.addEventListener("close", () => {
        const confirmed = dialog.returnValue === "gift";
        dialog.remove();
        resolve(confirmed);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  return {
    confirmGift, refreshReleaseQueue, releaseQueueHtml, saveReleaseAcceptance, saveReleaseMark,
    syncVisibleReleaseQueue, toggleHiddenReleases
  };
};
