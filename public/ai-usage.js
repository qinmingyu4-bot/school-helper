(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StudyBridgeAiUsage = factory();
})(globalThis, function () {
  "use strict";
  const ui = typeof module === "object" && module.exports ? require("./i18n") : globalThis.StudyBridgeI18n;
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const refreshLabels = { idle: "刷新额度", loading: "刷新中…", success: "已刷新", error: "重试刷新" };
  const refreshIcon = "M13 6A5 5 0 1 0 13 10M13 2v4H9";
  function refreshButton(iconOnly = false) {
    return `<button type="button" class="ai-usage-refresh${iconOnly ? " ai-usage-icon" : ""}" data-usage-refresh${iconOnly ? ` title="${ui.text(refreshLabels.idle)}"` : ""}>
      <svg aria-hidden="true" viewBox="0 0 16 16"><path d="${refreshIcon}"/></svg>
      <span class="ai-usage-refresh-label">${Object.values(refreshLabels).map((label) => `<span class="ai-usage-refresh-size" aria-hidden="true">${ui.text(label)}</span>`).join("")}<span data-usage-refresh-label>${ui.text(refreshLabels.idle)}</span></span>
    </button><span class="ai-usage-refresh-status" data-usage-refresh-status role="status" aria-live="polite" aria-atomic="true"></span>`;
  }
  const expired = "登录状态已失效。";
  const denied = "请重新验证访问权限。";
  const changed = "登录账号已变更，请刷新页面。";
  const authFailure = cause => cause.status === 401 || cause.status === 403;
  function markup(data, error = "", inCard = false) {
    if (!data) {
      const login = error === expired || error === denied
        ? ` <a href="/login" target="_blank" rel="noopener">${ui.text("重新登录")}</a>` : "";
      return `<p role="status">${esc(ui.text(error || "正在读取 AI 额度…"))}${login}</p>${refreshButton()}`;
    }
    if (data.unlimited) return `<div class="ai-usage-unlimited">
      <span>${ui.text("AI 额度")}</span><span class="ai-usage-balance" data-usage-summary>${ui.text("不限额")}</span>${refreshButton(true)}
    </div>
      ${error ? `<p role="status">${esc(ui.text(error))}</p>` : ""}`;
    const percent = Math.floor(data.remainingUsd / data.limitUsd * 100);
    const reset = data.resetsAt ? new Date(data.resetsAt) : null;
    const resetText = reset ? `${ui.text("恢复时间")} · ${reset.toLocaleString(ui.locale(), {
      year: inCard ? undefined : "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    })}` : ui.text("首次使用 AI 后，每 7 天恢复额度。");
    const heading = inCard ? "" : `<div class="ai-usage-title"><strong>${ui.text("本周 AI 额度")} · ${ui.membershipLabel(data.tier)}</strong><span>${ui.text("剩余")} ${percent}%</span></div>`;
    const plans = data.canUpgrade ? `<button type="button" data-usage-upgrade>${ui.text("升级 Plus")}</button>`
      : `<button type="button" data-usage-plans>${ui.text(inCard ? "查看套餐" : "查看会员套餐")}</button>`;
    return `${heading}
      <progress max="100" value="${percent}" aria-label="${ui.text("剩余 AI 额度")}"></progress>
      <div class="ai-usage-footer">
        <p${reset ? ` title="${esc(reset.toLocaleString(ui.locale()))}"` : ""}>${esc(resetText)}</p>
        <div class="ai-usage-actions">${plans}${refreshButton(true)}</div>
      </div>
      ${data.pendingUsd ? `<p>${ui.text("正在生成的任务已暂留部分额度，完成后按实际用量结算。")}</p>` : ""}
      ${data.estimatedUsd ? `<p>${ui.text("部分请求缺少实际用量，余额包含预估扣额；历史中断扣额可联系管理员核对。")}</p>` : ""}
      ${data.remainingUsd <= 0 ? `<p role="status">${ui.text("本周 AI 额度已用完，将在恢复时间自动补充。")}</p>` : ""}
      ${error ? `<p role="status">${esc(ui.text(error))}</p>` : ""}`;
  }
  function create({ request, getUser, openBilling, doc = document }) {
    let userId = null, role = null, data = null, error = "", generation = 0, pending = null, updated = 0, expanded = false;
    let feedback = "idle", feedbackGeneration = 0, feedbackTimer;
    const rendered = new WeakMap();
    function resetFeedback() { feedbackGeneration++; clearTimeout(feedbackTimer); feedback = "idle"; }
    function paintRefresh() {
      for (const button of doc.querySelectorAll("[data-usage-refresh]")) {
        button.dataset.refreshState = feedback;
        button.setAttribute("aria-busy", String(feedback === "loading"));
        button.setAttribute("aria-disabled", String(feedback === "loading"));
        const label = ui.text(refreshLabels[feedback]);
        button.querySelector("[data-usage-refresh-label]").textContent = label;
        if (button.hasAttribute("title")) button.title = label;
        button.querySelector("svg path").setAttribute("d", feedback === "success" ? "m3 8 3 3 7-7" : refreshIcon);
      }
      const status = feedback === "idle" ? "" : ui.text(feedback === "error" ? "刷新失败，请重试。" : refreshLabels[feedback]);
      for (const element of doc.querySelectorAll("[data-usage-refresh-status]")) {
        if (element.textContent !== status) element.textContent = status;
      }
    }
    function disclosureHtml() {
      return '<div class="ai-usage-disclosure" data-ai-usage data-usage-card></div>';
    }
    function cardHtml() {
      const content = markup(data, error, true);
      if (data?.unlimited) return content;
      const tier = data?.tier === "plus" ? "Plus" : data?.tier === "pro" ? "Pro" : ui.text("普通版");
      const title = data ? `${ui.text("本周 AI 额度")} <span class="ai-usage-tier">${tier}</span>` : ui.text("AI 额度");
      return `<details data-usage-disclosure>
        <summary><span>${title}</span><span class="ai-usage-balance" data-usage-summary></span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></summary>
        <div class="ai-usage-details">${content}</div>
      </details>`;
    }
    function render() {
      const card = cardHtml();
      for (const element of doc.querySelectorAll("[data-ai-usage]")) {
        const html = element.hasAttribute("data-usage-card") ? card : markup(data, error);
        if (rendered.get(element) === html) continue;
        const focusedAction = element.contains(doc.activeElement)
          ? ["summary", "[data-usage-refresh]", "[data-usage-upgrade]", "[data-usage-plans]"].find(selector => doc.activeElement.matches(selector)) : null;
        element.innerHTML = html;
        rendered.set(element, html);
        if (focusedAction) {
          const disclosure = element.querySelector("[data-usage-disclosure]");
          if (disclosure && focusedAction !== "summary") expanded = disclosure.open = true;
          (element.querySelector(focusedAction) || element.querySelector("[data-usage-refresh]"))?.focus({ preventScroll: true });
        }
      }
      for (const disclosure of doc.querySelectorAll("[data-usage-disclosure]")) disclosure.open = expanded;
      const balance = data?.unlimited ? ui.text("不限额")
        : data ? `${ui.text("剩余")} ${Math.floor(data.remainingUsd / data.limitUsd * 100)}%` : "—";
      for (const summary of doc.querySelectorAll("[data-usage-summary]")) {
        if (summary.textContent !== balance) summary.textContent = balance;
      }
      paintRefresh();
    }
    async function refresh(force = false) {
      const user = getUser(), current = user?.id || null;
      if (current !== userId || user?.role !== role) { role = user?.role; userId = current; data = null; error = ""; pending = null; updated = 0; expanded = false; resetFeedback(); generation++; render(); }
      if (!userId) return false;
      if (pending) return pending;
      if (!force && Date.now() - updated < 15000) return true;
      const token = ++generation, expectedUser = userId;
      const currentRequest = () => token === generation && getUser()?.id === expectedUser;
      const readUsage = async () => request("/api/me/ai-usage", { cache: "no-store" });
      async function recoverAccess(cause) {
        if (!authFailure(cause)) throw cause;
        if (!currentRequest()) return null;
        // A failed allowance read alone does not establish that the session expired.
        data = null; updated = 0; error = "";
        render();
        let session;
        try {
          session = await request("/api/me?view=workspace", { cache: "no-store" });
        } catch (check) {
          if (currentRequest()) error = check.status === 401 ? expired : check.status === 403 ? denied
            : "暂时无法确认登录状态，请检查网络后刷新重试。";
          return null;
        }
        if (!currentRequest()) return null;
        if (session?.user?.id !== expectedUser) { error = changed; return null; }
        return readUsage();
      }
      pending = Promise.resolve().then(async () => {
        try {
          const result = await readUsage().catch(recoverAccess);
          if (!result || !currentRequest()) return false;
          if (result.usage?.userId !== expectedUser) {
            data = null; updated = 0; error = changed;
            return false;
          }
          data = result.usage; error = ""; updated = Date.now();
          return true;
        } catch (cause) {
          if (currentRequest()) {
            updated = 0;
            error = authFailure(cause) || cause.name === "AbortError" ? "刷新失败，请重试。" : cause.message;
          }
          return false;
        } finally { if (token === generation) { pending = null; if (currentRequest()) render(); } }
      });
      return pending;
    }
    async function manualRefresh() {
      const expectedUser = getUser()?.id;
      if (!expectedUser || feedback === "loading") return;
      const work = refresh(true), started = Date.now(), token = ++feedbackGeneration;
      clearTimeout(feedbackTimer); feedback = "loading"; paintRefresh();
      const success = await work;
      // Keep fast local/cached responses perceptible without delaying the balance update.
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 650 - (Date.now() - started))));
      if (token !== feedbackGeneration || getUser()?.id !== expectedUser) return;
      feedback = success ? "success" : "error"; paintRefresh();
      feedbackTimer = setTimeout(() => { feedback = "idle"; paintRefresh(); }, 2000);
    }
    doc.addEventListener("toggle", (event) => {
      const disclosure = event.target;
      if (!disclosure.matches?.("[data-usage-disclosure]") || !disclosure.isConnected || disclosure.open === expanded) return;
      expanded = disclosure.open;
      render();
      if (expanded) void refresh();
    }, true);
    doc.addEventListener("keydown", (event) => {
      const disclosure = event.target.closest?.("[data-usage-disclosure]");
      if (event.key !== "Escape" || !disclosure?.open) return;
      expanded = false; render();
      disclosure.querySelector("summary").focus({ preventScroll: true });
      event.preventDefault();
    });
    doc.addEventListener("click", (event) => {
      if (event.target.closest("[data-usage-refresh]")) void manualRefresh();
      if ((event.target.closest("[data-usage-plans]") || (event.target.closest("[data-usage-upgrade]") && data?.canUpgrade)) && userId && getUser()?.id === userId) { expanded = false; render(); openBilling(); }
      if (event.target.closest('[data-settings-section="usage"]')) { render(); void refresh(true); }
    });
    const timer = setInterval(() => { if (!doc.hidden) void refresh(); }, 15000);
    doc.addEventListener("visibilitychange", () => { if (!doc.hidden) void refresh(true); });
    ui.subscribe(render);
    return { disclosureHtml, sync() { void refresh(); render(); }, refresh, stop() { clearInterval(timer); resetFeedback(); generation++; pending = null; data = null; expanded = false; } };
  }
  return { create, markup };
});
