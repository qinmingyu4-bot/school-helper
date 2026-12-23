"use strict";

window.StudyBridgeModules.mailboxActions = function ({
  $, api, appearanceController, chatSpaces, emailDraft, features, mailboxView, onAction, state, ui
}) {
  onAction("mailbox-settings", async (button) => {
    appearanceController.open();
    document.querySelector('.settings-dialog [data-settings-section="mailbox"]')?.click();
    return;
  });

  onAction("mailbox-*", async (button, action) => {
    await mailboxView.action(button);
    if (action === "mailbox-view" && ["reply", "learning"].includes(button.dataset.view)) document.getElementById(`mailbox-${button.dataset.view}-button`)?.focus({ preventScroll: true });
    return;
  });

  onAction("draft-email", async (button) => {
    if (emailDraft.generating) return;
    if (!$("emailOriginal")?.value.trim()) { emailDraft.error = ui.text("请先粘贴收到的邮件内容。"); features.coreRender.render(); $("emailOriginal")?.focus(); return; }
    const prompt = `请帮我处理这封邮件。\n邮件原文：${$("emailOriginal")?.value || ""}\n我想怎么回复：${$("emailGoal")?.value || ""}\n语气：${$("emailTone")?.value || ""}\n输出：${$("emailOutput")?.value || ""}`;
    const actor = state.user.id, request = {};
    emailDraft.request = request; emailDraft.generating = true; emailDraft.error = "";
    features.coreRender.render();
    const current = () => state.user?.id === actor && emailDraft.request === request;
    try {
      const data = await api(`/api/courses/${chatSpaces.general.id}/chat`, { method: "POST", body: { conversationId: "default", message: prompt, mode: "email" } });
      if (current()) emailDraft.output = features.coreText.formatText((data.messages || []).at(-1)?.content || "");
    } catch (error) { if (current()) emailDraft.error = error.message; }
    finally { if (current()) { emailDraft.generating = false; delete emailDraft.request; if (state.page === "email") features.coreRender.render(); } }
    return;
  });
};
