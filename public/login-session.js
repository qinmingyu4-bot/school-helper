"use strict";

// A pending id can only veto a workspace login. The user and all permissions
// must come from the fresh, cookie-authenticated response in this document.
window.StudyBridgeLoginSession = (() => {
  const key = "studybridge.pending-login";
  const marker = "confirmLogin";
  function prepare(id) {
    if (!id) throw new Error(window.StudyBridgeI18n.text("登录状态已变更，请重新登录。"));
    try {
      if (typeof sessionStorage.getItem !== "function" || typeof sessionStorage.removeItem !== "function") return false;
      const value = JSON.stringify({ id, at: Date.now() });
      sessionStorage.setItem(key, value);
      if (sessionStorage.getItem(key) === value) return true;
    } catch { /* Blocked storage uses the original pre-navigation check. */ }
    return false;
  }

  function take(url) {
    if (url.searchParams.get(marker) !== "1") return null;
    url.searchParams.delete(marker);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    try {
      const value = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      const pending = JSON.parse(value);
      const age = Date.now() - pending?.at;
      if (age >= 0 && age < 120000 && pending.id) return pending.id;
    } catch { /* An unreadable or expired handoff cannot confirm a login. */ }
    return "";
  }

  async function confirm(expectedId, read) {
    const ui = window.StudyBridgeI18n;
    let session;
    try {
      session = await read();
    } catch (error) {
      if (error.status === 401) throw new Error(ui.text("浏览器未保留登录状态。请在 HTTPS 页面允许本站 Cookie 后重新登录。"));
      throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
    }
    if (!expectedId || session?.user?.id !== expectedId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
    return session.user;
  }

  return { prepare, take, confirm };
})();
