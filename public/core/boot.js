"use strict";

window.StudyBridgeModules.coreBoot = function ({
  $, STUDENT_PAGES, api, appearanceController, canAccessAdminConsole, esc, features, feedbackView,
  isAdmin, loadPage, mailboxView, officeTools, root, setToast, state, ui
}) {
  function openPushLink(url) {
    // Let the page own its first request, cancellation and error handling.
    return url.searchParams.get("page") === "classmates"
      ? loadPage("classmates", { classmateChat: url.searchParams.get("classmateChat") || "" })
      : loadPage("schedule", { scheduleItem: url.searchParams.get("scheduleItem") });
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (event) => {
    if (!["studybridge-schedule-push", "studybridge-classmate-push"].includes(event.data?.type) || event.data.userId !== state.user?.id) return;
    const url = new URL(event.data.url, location.origin);
    if (url.origin === location.origin && url.pathname === "/app") void openPushLink(url).catch((error) => setToast(error.message));
  });

  async function apiWithTimeout(path, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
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

  function loadEntryPage(url, page, options) {
    // Pass the notification target into the first read, before setPage rewrites the URL.
    if (!options.officeShare && state.mode === "student" &&
        (url.searchParams.has("scheduleItem") || url.searchParams.has("classmateChat"))) return openPushLink(url);
    return loadPage(page, options);
  }

  function focusAdminUsersEntry(url) {
    if (state.page === "admin" && url.searchParams.get("section") === "users") $("adminUsersTitle")?.focus();
  }

  function entryMode(url, preferredMode) {
    if (!canAccessAdminConsole()) return "student";
    const requested = url.searchParams.get("section");
    state.adminSection = requested === "invites" ? "gifts" : requested || "overview";
    if (isAdmin()) {
      if (feedbackView.hasLink()) { state.adminSection = "feedback"; return "admin"; }
    }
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
      void features.coreActivity.reportUserActivity();
      const urlPage = entryUrl.searchParams.get("page");
      const billingResult = new URL(location.href).searchParams.get("billing");
      const mailboxResult = new URL(location.href).searchParams.get("mailbox");
      if (mailboxResult) mailboxView.setBanner(({ connected: ui.text("邮箱已绑定。可在设置中单独开启自动 AI 分析。"), denied: ui.text("此次邮箱授权未完成，你仍可以粘贴邮件生成回复。"), failed: ui.text("邮箱绑定未成功，请在设置中重试。") })[mailboxResult] || ui.text("请在设置中查看邮箱连接状态。"), { showInbox: mailboxResult === "connected" });
      const savedPage = localStorage.getItem("studybridge.page");
      const officeShare = officeTools.takeSharedLink();
      const savedView = history.state?.sbMobile;
      const plainMobile = entryUrl.pathname === "/app" && state.mode === "student"
        && window.matchMedia?.("(max-width: 900px)")?.matches && !urlPage && !officeShare
        && !["billing", "mailbox", "scheduleItem", "classmateChat"].some(key => entryUrl.searchParams.has(key));
      const resume = plainMobile && savedView?.userId === state.user.id && savedView.view === "page"
        && STUDENT_PAGES.includes(savedView.page) && savedView.page !== "menu" ? savedView.page : null;
      const entryMenu = Boolean(plainMobile && !resume);
      const destination = entryMenu ? "menu" : urlPage || resume || savedPage || "study";
      const initialPage = loadEntryPage(entryUrl, destination, { officeShare, entryMenu });
      window.performance.mark("studybridge:workspace-mounted");
      await initialPage;
      focusAdminUsersEntry(entryUrl);
      window.performance.mark("studybridge:initial-page-settled");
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
    apiWithTimeout, boot, confirmWorkspaceSession, entryMode, focusAdminUsersEntry, loadEntryPage
  };
};
