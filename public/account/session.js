"use strict";

window.StudyBridgeModules.accountSession = function ({
  $, STUDENT_PAGES, api, appearanceController, canManageInvites, esc, features, feedbackView, isAdmin,
  loadPage, mailboxView, officeTools, root, scheduleCalendarView, setToast, state, ui
}) {
  async function openPushSchedule(url) {
    const userId = state.user?.id;
    const id = url.searchParams.get("scheduleItem");
    await features.scheduleUpcoming.loadScheduleItems(false);
    if (!userId || state.user?.id !== userId) return;
    const item = state.scheduleItems.find((row) => row.id === id);
    if (item) {
      const date = scheduleCalendarView.buildModel({ items: [item] }).rows[0]?.startDay;
      if (date) { state.scheduleMonth = date.slice(0, 7); state.scheduleSelectedDate = date; }
    }
    await loadPage("schedule");
  }
  async function openPushClassmate(url) {
    const userId = state.user?.id;
    const result = await api("/api/classmates");
    if (!userId || state.user?.id !== userId) return;
    const chatId = url.searchParams.get("classmateChat");
    const chat = result.classmates?.find((item) => item.id === chatId);
    state.classmates = result;
    state.activeClassmateId = chat?.id || "";
    state.classmateChatOpen = Boolean(chat); state.classmateProfileOpen = false;
    state.directMessages = []; state.directMessageReadIds = [];
    await loadPage("classmates");
  }
  function openPushLink(url) {
    return url.searchParams.get("page") === "classmates" ? openPushClassmate(url) : openPushSchedule(url);
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (event) => {
    if (!["studybridge-schedule-push", "studybridge-classmate-push"].includes(event.data?.type) || event.data.userId !== state.user?.id) return;
    const url = new URL(event.data.url, location.origin);
    if (url.origin === location.origin && url.pathname === "/app") void openPushLink(url).catch((error) => setToast(error.message));
  });

  async function apiWithTimeout(path, options = {}) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      return await api(path, { ...options, signal: controller.signal });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function confirmWorkspaceSession(expectedId) {
    let session;
    try {
      session = await apiWithTimeout("/api/me?view=workspace", { cache: "no-store" });
    } catch (error) {
      if (error.status === 401) throw new Error(ui.text("浏览器未保留登录状态。请在 HTTPS 页面允许本站 Cookie 后重新登录。"));
      throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
    }
    if (!expectedId || session?.user?.id !== expectedId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
    return session.user;
  }

  function loadLoginConfig() {
    return Promise.all([
      apiWithTimeout("/api/auth/google/config").catch(() => ({ enabled: false })),
      apiWithTimeout("/api/auth/config").catch(() => null)
    ]);
  }

  function entryMode(url, preferredMode) {
    if (!canManageInvites()) return "student";
    if (isAdmin() && feedbackView.hasLink()) return "admin";
    const page = url.searchParams.get("page");
    if (page === "admin") return "admin";
    return !STUDENT_PAGES.includes(page) && preferredMode === "admin" ? "admin" : "student";
  }

  async function boot() {
    window.performance.mark("studybridge:boot-start");
    const entryUrl = new URL(location.href);
    const loginConfig = entryUrl.pathname === "/login" ? loadLoginConfig() : null;
    let unauthenticated = false;
    try {
      const data = await apiWithTimeout("/api/me?view=workspace").catch((error) => {
        if (error.status === 401) { unauthenticated = true; return null; }
        throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
      }).finally(() => window.performance.mark("studybridge:session-settled"));
      if (unauthenticated) {
        history.replaceState(null, "", `/login${location.search}${officeTools.sharedLink ? officeTools.shareFragment(officeTools.sharedLink) : ""}`);
        const [google, authConfig] = await (loginConfig || loadLoginConfig());
        state.authConfig = authConfig;
        state.googleEnabled = Boolean(google.enabled);
        const authError = new URL(location.href).searchParams.get("authError");
        if (authError) state.toast = authError;
        else if (!authConfig) state.toast = ui.text("注册配置暂时无法读取，请刷新后重试。");
        const requestedMode = entryUrl.searchParams.get("authMode");
        if (requestedMode === "register" || requestedMode === "reset") state.authMode = requestedMode;
        document.title = ui.text("登录 · StudyBridge");
        features.coreRender.render();
        if (requestedMode === "reset") {
          try {
            const email = sessionStorage.getItem("studybridge.reset-email");
            sessionStorage.removeItem("studybridge.reset-email");
            if (email) $("authEmail").value = email;
          } catch { /* Private browsing may disable session storage. */ }
        }
        return;
      }
      if (!data?.user?.id) throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
      document.title = ui.text("学习空间 · StudyBridge");
      state.user = data.user;
      const savedTool = localStorage.getItem("studybridge.tool");
      state.tool = ["notes", "docs", "sheets", "slides", "images", "cheatsheet", "email"].includes(savedTool) ? savedTool : "notes";
      state.mode = entryMode(entryUrl, localStorage.getItem("studybridge.mode"));
      void features.adminActivity.reportUserActivity();
      const urlPage = entryUrl.searchParams.get("page");
      const billingResult = new URL(location.href).searchParams.get("billing");
      const mailboxResult = new URL(location.href).searchParams.get("mailbox");
      if (mailboxResult) mailboxView.setBanner(({ connected: ui.text("邮箱已绑定。可在设置中单独开启自动 AI 分析。"), denied: ui.text("此次邮箱授权未完成，你仍可以粘贴邮件生成回复。"), failed: ui.text("邮箱绑定未成功，请在设置中重试。") })[mailboxResult] || ui.text("请在设置中查看邮箱连接状态。"), { showInbox: mailboxResult === "connected" });
      const savedPage = localStorage.getItem("studybridge.page");
      const initialPage = loadPage(urlPage || savedPage || "study", { officeShare: officeTools.takeSharedLink() });
      window.performance.mark("studybridge:workspace-mounted");
      await initialPage;
      window.performance.mark("studybridge:initial-page-settled");
      if (entryUrl.searchParams.has("scheduleItem") || entryUrl.searchParams.has("classmateChat")) await openPushLink(entryUrl);
      const wechatResult = entryUrl.searchParams.get("wechatSettings");
      if (["link", "bound", "verified", "error"].includes(wechatResult)) {
        appearanceController.open();
        document.querySelector('[data-settings-section="security"]')?.click();
        const result = document.querySelector(".settings-wechat-feedback");
        if (result && wechatResult !== "link") result.textContent = ui.text(wechatResult === "error" ? entryUrl.searchParams.get("authError") || "微信授权未完成，请重试。" :
          wechatResult === "bound" ? "微信已绑定。" : "微信验证成功。");
        const clean = new URL(location.href);
        clean.searchParams.delete("wechatSettings");
        clean.searchParams.delete("authError");
        history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
      }
      if (["return", "cancelled"].includes(billingResult)) {
        appearanceController.open();
        const settings = document.querySelector(".settings-dialog[open]");
        settings?.querySelector('[data-settings-section="billing"]')?.click();
        const details = settings?.querySelector(".billing-details");
        if (details) details.open = true;
        const clean = new URL(location.href); clean.searchParams.delete("billing"); history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
      }
    } catch (error) {
      root.innerHTML = ui.html`<main class="auth-shell"><section class="auth-card"><h1>StudyBridge</h1><p class="notice">${esc(error.message)}</p><button onclick="location.reload()">刷新</button></section></main>`;
    }
  }

  return {
    openPushLink, apiWithTimeout, confirmWorkspaceSession, entryMode, boot
  };
};
