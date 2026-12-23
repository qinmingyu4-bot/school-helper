"use strict";

window.StudyBridgeModules.accountAuthActions = function ({
  $, api, appearanceController, classmateNotifications, classmatePendingMessages, dmAttachments, emailDraft,
  features, learningLoop, loadPage, mailboxView, officeTools, onAction, root, runtime, state, studyReplies,
  studyTasks, ui, uploadPreviewUrls
}) {
  onAction("auth-tab", async (button) => {
    features.accountAuth.switchAuthMode(button.dataset.tab);
    return;
  });

  onAction("login", async (button) => {
    const entryUrl = new URL(location.href);
    state.toast = "";
    const data = await api("/api/auth/login?view=workspace", { method: "POST", body: { identifier: $("authEmail")?.value || "", password: $("authPassword")?.value || "" } });
    const confirmedUser = await features.accountSession.confirmWorkspaceSession(data.user?.id);
    if (entryUrl.searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
    state.user = confirmedUser;
    state.mode = features.accountSession.entryMode(entryUrl, "student");
    await loadPage(entryUrl.searchParams.get("page") || "study", { officeShare: officeTools.takeSharedLink() });
    if (entryUrl.searchParams.has("scheduleItem") || entryUrl.searchParams.has("classmateChat")) await features.accountSession.openPushLink(entryUrl);
    return;
  });

  onAction("register", async (button) => {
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
        inviteCode: $("authInvite")?.value || "",
        emailCode: $("authEmailCode")?.value || ""
      }
    });
    const confirmedUser = await features.accountSession.confirmWorkspaceSession(data.user?.id);
    if (new URL(location.href).searchParams.get("continue") === "testing_server") return location.replace("/testing_server");
    state.user = confirmedUser;
    state.mode = "student";
    await loadPage("profile", { officeShare: officeTools.takeSharedLink() });
    return;
  });

  onAction("send-email-code", async (button) => {
    const input = $("authEmail");
    const email = features.accountAuth.authEmail();
    const key = features.accountAuth.emailCodeKey(email);
    const reset = state.authMode === "reset";
    if (!email || !input.checkValidity()) { input?.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
    if (!reset && state.authConfig?.inviteRequired && !$("authInvite")?.value.trim()) { $("authInvite")?.focus(); throw new Error(ui.text("请先填写邀请码。")); }
    if (features.accountAuth.sendingEmailCodes.has(key)) return;
    features.accountAuth.sendingEmailCodes.add(key);
    features.accountAuth.updateEmailCooldown();
    features.accountAuth.authMessage("");
    try {
      const data = await api(reset ? "/api/auth/request-password-reset" : "/api/auth/send-verification", {
        method: "POST", body: reset ? { email } : { email, inviteCode: $("authInvite")?.value || "" }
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
    return;
  });

  onAction("wechat-login", async (button) => {
    button.disabled = true;
    try {
      const result = await api("/api/auth/wechat/start", { method: "POST", body: {
        target: Object.fromEntries(new URLSearchParams(location.search)), share: officeTools.sharedLink, inviteCode: $("authInvite")?.value || ""
      } });
      location.assign(result.location);
    } catch (error) { button.disabled = false; throw error; }
    return;
  });

  onAction("google-login", async (button) => {
    const params = new URLSearchParams({ mode: button.dataset.authMode || "login" });
    if (button.dataset.authMode === "register") params.set("inviteCode", $("authInvite")?.value || "");
    const entry = new URL(location.href);
    if (entry.searchParams.get("continue") === "testing_server") params.set("continue", "testing_server");
    for (const key of ["page", "scheduleItem", "classmateChat"]) {
      if (entry.searchParams.has(key)) params.set(key, entry.searchParams.get(key));
    }
    location.assign(`/api/auth/google/start?${params}`);
    return;
  });

  onAction(["forgot-password", "back-to-login"], async (button, action) => {
    const value = $("authEmail")?.value.trim() || "";
    features.accountAuth.switchAuthMode(action === "forgot-password" ? "reset" : "login", { email: value.includes("@") ? value : "", focus: "authEmail" });
    return;
  });

  onAction("confirm-password-reset", async (button, action) => {
    if (features.accountAuth.passwordResetPending) return;
    const input = $("authEmail");
    const email = features.accountAuth.authEmail();
    if (!email || !input.checkValidity()) { input.reportValidity(); throw new Error(ui.text("请先填写正确的邮箱地址。")); }
    const code = $("authEmailCode");
    if (!/^\d{6}$/.test(code.value.trim())) {
      code.focus();
      throw new Error(ui.text("请先向邮箱发送验证码，再填写收到的 6 位验证码。"));
    }
    features.accountAuth.passwordResetPending = true;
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
      features.accountAuth.passwordResetPending = false;
      const submit = root.querySelector('[data-action="confirm-password-reset"]');
      if (submit) submit.disabled = false;
    }
    return;
  });

  onAction("logout", async (button) => {
    const result = await features.accountSession.apiWithTimeout("/api/auth/logout", { method: "POST" });
    learningLoop.reset();
    classmateNotifications.stop();
    dmAttachments.reset();
    classmatePendingMessages.clear();
    mailboxView.reset();
    for (const key of Object.keys(emailDraft)) delete emailDraft[key];
    runtime.scheduleQuickRequest?.abort();
    runtime.scheduleExtractionRequest?.abort();
    features.scheduleQuick.cancelScheduleVoice(); state.scheduleVoiceFile = null;
    appearanceController.reset();
    for (const url of uploadPreviewUrls.values()) URL.revokeObjectURL(url);
    uploadPreviewUrls.clear();
    clearTimeout(runtime.learningStyleTimer);
    runtime.learningStyleEditor?.saver.dispose();
    runtime.learningStyleEditor = null;
    for (const reply of studyReplies.values()) reply.controller.abort();
    runtime.deferredStudyReply = null; runtime.deferredStudyTasks = false;
    studyTasks?.clear();
    features.studyHistory.studyHistoryCache.clear();
    localStorage.removeItem("studybridge.page");
    location.replace(result?.betaSignedOut ? "/beta/signed-out" : "/login");
    return true;
  });
};
