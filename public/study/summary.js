"use strict";

window.StudyBridgeModules.studySummary = function ({
  activeStudyReply, activeStudyTask, api, esc, features, loadPage, officeTools, root, runtime, setToast,
  state, studyReplyKey, studySummaries, ui
}) {
  function canSummarizeStudyChat() {
    return state.activeCourseId && !features.studyHistory.studySendBlocked() && !features.studyDirectory.studyHistoryPending() && !activeStudyReply() && !activeStudyTask()
      && state.messages.some((message) => message.id && typeof message.content === "string" && message.content.trim());
  }

  function studySummaryButtonState() {
    const pending = studySummaries.has(studyReplyKey());
    return { pending, disabled: pending || !canSummarizeStudyChat(), label: ui.text(pending ? "正在总结…" : "总结成文档") };
  }

  function updateStudySummaryButton() {
    const button = root.querySelector('[data-action="summarize-study-chat"]');
    if (!button) return;
    const { pending, disabled, label } = studySummaryButtonState();
    if (button.disabled !== disabled) button.disabled = disabled;
    if (button.textContent !== label) button.textContent = label;
    if (button.getAttribute?.("aria-busy") !== String(pending)) button.setAttribute("aria-busy", String(pending));
  }

  async function summarizeStudyChat() {
    const key = studyReplyKey();
    if (studySummaries.has(key) || !canSummarizeStudyChat()) return;
    const userId = state.user.id, courseId = state.activeCourseId, conversationId = state.activeConversationId;
    const generation = runtime.pageLoadGeneration;
    const isCurrent = () => state.page === "study" && generation === runtime.pageLoadGeneration && studyReplyKey() === key;
    studySummaries.add(key);
    updateStudySummaryButton();
    let project;
    try {
      ({ project } = await api(`/api/courses/${encodeURIComponent(courseId)}/chat-summary`, {
        method: "POST", body: { ownerId: userId, conversationId, language: ui.getLanguage() }
      }));
      if (!/^office_[\w-]{1,80}$/.test(project?.id || "")) throw new Error(ui.text("聊天总结暂未完成，请重试。"));
      officeTools.invalidate(userId);
    } catch (error) {
      if (isCurrent()) {
        const message = ui.text(error.message);
        setToast(message);
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast" role="status">${esc(message)}</div>`);
      }
      return;
    } finally {
      studySummaries.delete(key);
      if (state.page === "study" && studyReplyKey() === key) updateStudySummaryButton();
    }
    if (isCurrent() && !activeStudyReply() && !activeStudyTask()) {
      await loadPage("tools", { officeDocumentId: project.id });
    }
  }

  return {
    studySummaryButtonState, summarizeStudyChat, updateStudySummaryButton
  };
};
