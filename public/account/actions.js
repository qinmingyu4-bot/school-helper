"use strict";

window.StudyBridgeModules.accountActions = function ({
  $, api, appearanceController, features, loadPage, officeTools, onAction, root, runtime, state, ui
}) {
  onAction("auth-tab", async (button) => {
    features.accountAuth.switchAuthMode(button.dataset.tab);
  });

  onAction("login", async () => {
    const entryUrl = new URL(location.href);
    state.toast = "";
    const data = await api("/api/auth/login?view=workspace", { method: "POST", body: { identifier: $("authEmail")?.value || "", password: $("authPassword")?.value || "" } });
    const confirmedUser = await features.coreBoot.confirmWorkspaceSession(data.user?.id);
    if (entryUrl.searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
    state.user = confirmedUser;
    state.mode = features.coreBoot.entryMode(entryUrl, "student");
    await features.coreBoot.loadEntryPage(entryUrl, entryUrl.searchParams.get("page") || "study", { officeShare: officeTools.takeSharedLink() });
    features.coreBoot.focusAdminUsersEntry(entryUrl);
  });

  onAction("register", async () => {
    if (!state.authConfig) throw new Error(ui.text("注册配置暂时无法读取，请刷新后重试。"));
    if (state.authConfig.emailVerificationRequired && !/^\d{6}$/.test($("authEmailCode")?.value.trim() || "")) {
      $("authEmailCode")?.focus();
      throw new Error(ui.text("请先向邮箱发送验证码，再填写收到的 6 位验证码。"));
    }
    const data = await api("/api/auth/register?view=workspace", {
      method: "POST",
      body: {
        name: $("authName")?.value || "",
        email: $("authEmail")?.value || "",
        password: $("authPassword")?.value || "",
        passwordConfirm: $("authPasswordConfirm")?.value || "",
        emailCode: $("authEmailCode")?.value || ""
      }
    });
    const confirmedUser = await features.coreBoot.confirmWorkspaceSession(data.user?.id);
    if (new URL(location.href).searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
    state.user = confirmedUser;
    state.mode = "student";
    await loadPage("profile", { officeShare: officeTools.takeSharedLink() });
  });

  onAction("send-email-code", async () => {
    const input = $("authEmail");
    const email = features.accountAuth.authEmail();
    const key = features.accountAuth.emailCodeKey(email);
    const reset = state.authMode === "reset";
    if (!email || !input.checkValidity()) { input?.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
    if (features.accountAuth.sendingEmailCodes.has(key)) return;
    features.accountAuth.sendingEmailCodes.add(key);
    features.accountAuth.updateEmailCooldown();
    features.accountAuth.authMessage("");
    try {
      const data = await api(reset ? "/api/auth/request-password-reset" : "/api/auth/send-verification", {
        method: "POST", body: { email }
      });
      features.accountAuth.startEmailCooldown(key, data.resendAfter || 0);
      if (features.accountAuth.emailCodeKey(features.accountAuth.authEmail()) !== key || state.user) return;
      if (reset) {
        features.accountAuth.authMessage(ui.text("如果该邮箱已注册，请查收验证码。收不到时请检查垃圾邮件，或稍后重新发送。"));
      } else if (data.emailDelivery === "disabled") features.accountAuth.authMessage(data.message);
      else if (data.emailDelivery === "page") {
        $("authEmailCode").value = data.emailCode;
        features.accountAuth.authMessage(data.message);
      } else features.accountAuth.authMessage(ui.message`验证码已发送至 ${email}，${Math.ceil(data.expiresIn / 60)} 分钟内有效。请查看收件箱或垃圾邮件。`);
    } catch (error) {
      if (error.retryAfter) features.accountAuth.startEmailCooldown(key, error.retryAfter);
      if (features.accountAuth.emailCodeKey(features.accountAuth.authEmail()) === key && !state.user) throw error;
    } finally {
      features.accountAuth.sendingEmailCodes.delete(key);
      features.accountAuth.updateEmailCooldown();
    }
  });

  onAction("google-login", async (button) => {
    const params = new URLSearchParams({ mode: button.dataset.authMode || "login" });
    const entry = new URL(location.href);
    if (entry.searchParams.get("continue") === "testing_server") params.set("continue", "testing_server");
    for (const key of ["page", "section", "scheduleItem", "classmateChat"]) {
      if (entry.searchParams.has(key)) params.set(key, entry.searchParams.get(key));
    }
    location.assign(`/api/auth/google/start?${params}`);
  });

  onAction(["forgot-password", "back-to-login"], async (button, action) => {
    const value = $("authEmail")?.value.trim() || "";
    features.accountAuth.switchAuthMode(action === "forgot-password" ? "reset" : "login", { email: value.includes("@") ? value : "", focus: "authEmail" });
  });

  onAction("confirm-password-reset", async (button, action) => {
    if (runtime.passwordResetPending) return;
    const input = $("authEmail");
    const email = features.accountAuth.authEmail();
    if (!email || !input.checkValidity()) { input.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
    const code = $("authEmailCode");
    if (!/^\d{6}$/.test(code.value.trim())) {
      code.focus();
      throw new Error(ui.text("请先向邮箱发送验证码，再填写收到的 6 位验证码。"));
    }
    runtime.passwordResetPending = true;
    button.disabled = true;
    features.accountAuth.authMessage("");
    const isCurrent = () => !state.user && state.authMode === "reset" && features.accountAuth.authEmail() === email;
    try {
      await api("/api/auth/reset-password", { method: "POST", body: {
        email, emailCode: code.value, password: $("authPassword").value, passwordConfirm: $("authPasswordConfirm").value
      } });
      if (isCurrent()) features.accountAuth.switchAuthMode("login", { email, message: "密码已重置，请使用新密码登录。", focus: "authPassword" });
    } catch (error) {
      if (isCurrent()) throw error;
    } finally {
      runtime.passwordResetPending = false;
      const submit = root.querySelector('[data-action="confirm-password-reset"]');
      if (submit) submit.disabled = false;
    }
  });

  onAction("settings", async () => {
    features.scheduleQuick.cancelScheduleVoice();
    clearTimeout(runtime.learningStyleTimer);
    if ($("englishTerms")) void features.accountPreferences.captureLearningStyle().saver.flush().catch(() => {});
    appearanceController.open();
  });
};
