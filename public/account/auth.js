"use strict";

window.StudyBridgeModules.accountAuth = function ({
  $, brandMarkHtml, esc, root, state, ui
}) {
  function authHtml(mode) {
    const register = mode === "register";
    const reset = mode === "reset";
    const registerWithCode = register && state.authConfig?.emailVerificationRequired !== false;
    return ui.html`
      <main class="auth-shell auth-entry">
        <header class="auth-header">
          <a class="auth-brand" href="/landing.html" aria-label="StudyBridge 首页">
            ${brandMarkHtml()}
            <span>StudyBridge.</span>
          </a>
          ${ui.selector()}
          <a class="auth-home-link" href="/landing.html">返回首页 <span aria-hidden="true">↗</span></a>
        </header>
        <div class="auth-content">
        <section class="auth-card" aria-labelledby="authTitle">
          <div class="auth-intro">
            <p class="auth-eyebrow">YOUR STUDY, CONNECTED</p>
            <h1 id="authTitle">${reset ? ui.text("重置密码") : register ? ui.text("创建你的学习空间") : ui.text("欢迎回到 StudyBridge")}</h1>
            <p>${reset ? ui.text("使用账号邮箱接收验证码，然后设置新密码。") : register ? ui.text("注册普通账号，填写有效邀请码可成为 Plus 用户。") : ui.text("Google 可直接进入，首次使用将自动创建普通账号。")}</p>
          </div>
          ${reset ? "" : ui.html`<div class="segmented" role="group" aria-label="选择登录或注册">
            <button data-action="auth-tab" data-tab="login" aria-pressed="${!register}" class="${register ? "" : "active"}">登录</button>
            <button data-action="auth-tab" data-tab="register" aria-pressed="${register}" class="${register ? "active" : ""}">注册</button>
          </div>`}
          ${!reset && state.authConfig?.wechatEnabled ? ui.html`
            <button type="button" class="ghost wide" data-action="wechat-login">使用微信继续</button>
            <p class="auth-code-help">首次使用微信会创建账号。已有账号请先按原方式登录，再到设置绑定微信。</p>` : ""}
          ${register ? ui.html`<label>姓名<input id="authName" placeholder="你的名字"></label>` : ""}
          ${register || reset ? '<label>Email<input id="authEmail" type="email" autocomplete="email" placeholder="you@example.com"></label>'
            : ui.html`<label>邮箱或 SB ID<input id="authEmail" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="输入邮箱或 SB ID"></label>`}
          ${reset ? authCodeHtml(true) : ""}
          <label>${ui.text(reset ? "新密码" : "密码")}<input id="authPassword" type="password" autocomplete="${register || reset ? "new-password" : "current-password"}" placeholder="${ui.text(reset ? "8–128 个字符" : "至少 8 位")}"></label>
          ${register || reset ? ui.html`<label>${ui.text(reset ? "确认新密码" : "确认密码")}<input id="authPasswordConfirm" type="password" autocomplete="new-password" placeholder="再输入一次密码"></label>` : ""}
          ${register ? ui.html`
            <label>邀请码（选填）<input id="authInvite" placeholder="有邀请码可成为 Plus 用户" aria-describedby="authInviteHelp"></label><p id="authInviteHelp" class="auth-code-help">留空即可注册普通用户，也可登录后在设置中补填。Plus 享有 4 倍每周 AI 额度。</p>
            ${registerWithCode ? authCodeHtml(false) : ""}
          ` : ""}
          ${reset ? ui.html`
            <button class="primary wide" data-action="confirm-password-reset" ${passwordResetPending ? "disabled" : ""}>保存新密码</button>
            <button class="link-button" data-action="back-to-login">返回登录</button>
          ` : ui.html`
            <button class="primary wide" data-action="${register ? "register" : "login"}" ${register && !state.authConfig ? "disabled" : ""}>${ui.text(register ? "创建账号" : "登录")}</button>
            <div class="or-line"><span>或</span></div>
            <button class="ghost wide auth-google" data-action="google-login" data-auth-mode="${mode}" ${state.googleEnabled ? "" : "disabled"}>使用 Google 继续${state.googleEnabled ? "" : ui.text("待配置")}</button>
            ${register ? "" : ui.html`<button class="link-button" data-action="forgot-password">忘记密码？</button>`}
          `}
          <p class="notice auth-feedback" role="status" aria-live="polite" ${state.toast ? "" : "hidden"}>${esc(ui.text(state.toast))}</p>
        </section>
        <p class="auth-footnote">课程、资料与对话，都在你的学习空间。</p>
        </div>
      </main>
    `;
  }

  function authCodeHtml(reset) {
    return ui.html`<label for="authEmailCode">邮箱验证码</label>
      <div class="inline-fields">
        <input id="authEmailCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" aria-describedby="authCodeHelp" placeholder="输入 6 位验证码">
        <button data-action="send-email-code">发送验证码</button>
      </div>
      <p id="authCodeHelp" class="auth-code-help">${ui.text(reset
        ? "验证码会发送到已注册的邮箱，请查看收件箱或垃圾邮件。"
        : "确认邮箱无误后发送验证码，收取邮件并填写后才能创建账号。")}</p>`;
  }

  let passwordResetPending = false;
  const emailCooldowns = new Map();
  const sendingEmailCodes = new Set();
  const emailCodeKey = (email) => `${state.authMode}:${email}`;
  const authEmail = () => $("authEmail")?.value.trim().toLowerCase() || "";
  function switchAuthMode(mode, { email = "", message = "", focus } = {}) {
    state.authMode = mode;
    state.toast = message;
    root.innerHTML = authHtml(mode);
    $("authEmail").value = email;
    updateEmailCooldown();
    if (focus) $(focus)?.focus();
  }
  let emailCooldownTimer;
  function authMessage(message) {
    const node = root.querySelector(".auth-feedback");
    if (node) { node.textContent = message; node.hidden = !message; }
  }
  function updateEmailCooldown() {
    const button = root.querySelector('[data-action="send-email-code"]');
    if (!button) { clearInterval(emailCooldownTimer); emailCooldownTimer = null; return; }
    const key = emailCodeKey(authEmail());
    const sending = sendingEmailCodes.has(key);
    const seconds = Math.max(0, Math.ceil(((emailCooldowns.get(key) || 0) - Date.now()) / 1000));
    button.disabled = sending || seconds > 0;
    button.textContent = sending ? ui.text("发送中…") : seconds ? ui.message`${seconds} 秒后重发` : ui.text("发送验证码");
    if (seconds > 0 && !emailCooldownTimer) emailCooldownTimer = setInterval(updateEmailCooldown, 1000);
    if (!seconds && emailCooldownTimer) { clearInterval(emailCooldownTimer); emailCooldownTimer = null; }
  }
  function startEmailCooldown(key, seconds) {
    emailCooldowns.set(key, Date.now() + seconds * 1000);
    clearInterval(emailCooldownTimer);
    emailCooldownTimer = null;
    updateEmailCooldown();
  }

  return {
    authHtml,
    get passwordResetPending() { return passwordResetPending; }, set passwordResetPending(value) { passwordResetPending = value; },
    sendingEmailCodes, emailCodeKey, authEmail, switchAuthMode, authMessage, updateEmailCooldown,
    startEmailCooldown
  };
};
