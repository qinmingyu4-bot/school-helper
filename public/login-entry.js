(() => {
  "use strict";
  const ui = window.StudyBridgeI18n;
  const form = document.querySelector(".auth-card");
  const identifier = document.getElementById("authEmail");
  const submit = form.querySelector('[type="submit"]');
  const google = form.querySelector('[data-action="google-login"]');
  const feedback = form.querySelector(".auth-feedback");
  const entry = new URL(location.href);

  function timeoutSignal(milliseconds) {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return AbortSignal.timeout(milliseconds);
    }
    if (typeof AbortController === "undefined") return undefined;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), milliseconds);
    return controller.signal;
  }

  // Let the existing Office entry capture its share fragment before any OAuth redirect.
  if (new URLSearchParams(entry.hash.slice(1)).has("office")) {
    entry.searchParams.set("authMode", "login");
    location.replace("/login" + entry.search + entry.hash);
    return;
  }
  ui.bindStatic(document.body);
  ui.bindStatic(document.querySelector("title"));
  const show = message => {
    feedback.textContent = message;
    feedback.hidden = !message;
  };
  form.querySelector('[data-action="forgot-password"]').addEventListener("click", () => {
    try { sessionStorage.setItem("studybridge.reset-email", identifier.value.includes("@") ? identifier.value.trim() : ""); } catch {}
  });
  google.onclick = () => location.assign("/api/auth/google/start?mode=login");
  fetch("/api/auth/google/config", { signal: timeoutSignal(10000) })
    .then(response => response.ok ? response.json() : null)
    .then(config => {
      google.disabled = !config?.enabled;
      if (!config?.wechatEnabled) return;
      const wechat = document.createElement("button");
      wechat.type = "button";
      wechat.className = "auth-google";
      wechat.dataset.action = "wechat-login";
      wechat.textContent = ui.text("使用微信继续");
      const note = document.createElement("p");
      note.className = "auth-code-help";
      note.textContent = ui.text("首次使用微信会创建账号。已有账号请先按原方式登录，再到设置绑定微信。");
      wechat.onclick = async () => {
        if (wechat.disabled || submit.disabled) return;
        wechat.disabled = true;
        show("");
        try {
          const response = await fetch("/api/auth/wechat/start", {
            method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
            body: JSON.stringify({ mode: "login" }), signal: timeoutSignal(10000)
          });
          const result = await response.json();
          if (!response.ok || !result?.location) throw new Error();
          if (!submit.disabled) location.assign(result.location);
        } catch {
          show(ui.text("微信授权未完成，请重试。"));
        } finally { wechat.disabled = false; }
      };
      google.after(wechat, note);
    })
    .catch(() => { google.disabled = true; });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    show("");
    try {
      const response = await fetch("/api/auth/login?view=workspace", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: identifier.value, password: document.getElementById("authPassword").value }),
        signal: timeoutSignal(20000)
      });
      const data = await response.json();
      if (!response.ok) {
        const seconds = Math.ceil(Number(response.headers.get("retry-after")));
        throw new Error(response.status === 429 && seconds > 0
          ? ui.message`登录尝试过于频繁，请在 ${seconds} 秒后重试。` : ui.text(data.error || "登录失败，请重试。"));
      }
      const session = await fetch("/api/me?view=workspace", { credentials: "same-origin", cache: "no-store", signal: timeoutSignal(10000) });
      if (session.status === 401) throw new Error(ui.text("浏览器未保留登录状态。请在 HTTPS 页面允许本站 Cookie 后重新登录。"));
      if (!session.ok) throw new Error(ui.text("暂时无法确认登录状态，请检查网络后刷新重试。"));
      if (!data.user?.id || (await session.json()).user?.id !== data.user.id) throw new Error(ui.text("登录状态已变更，请重新登录。"));
      location.replace("/app?page=study" + entry.hash);
    } catch (error) {
      show(error.name === "TimeoutError" || error.name === "AbortError" || error instanceof TypeError ? ui.text("暂时无法确认登录状态，请检查网络后刷新重试。") : error.message);
      submit.disabled = false;
    }
  });
  submit.disabled = false;
  window.addEventListener("pageshow", event => { if (event.persisted) submit.disabled = false; });
})();
