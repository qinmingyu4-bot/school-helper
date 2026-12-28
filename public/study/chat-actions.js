"use strict";

window.StudyBridgeModules.studyChatActions = function ({
  $, activeStudyReply, activeStudyTask, api, conversationEditor, courseChats, features, loadPage,
  onAction, runtime, setToast, state, studyComposer, studyDrafts, studyReplyKey, studyTasks, ui
}) {
  onAction("study-older", async (button) => {
    await features.studyHistory.loadOlderStudy(button);
  });

  onAction("retry-study", async () => {
    await loadPage("study");
  });

  onAction("retry-study-status", async () => {
    await features.studyHistory.retryStudyStatus();
  });

  onAction("select-course", async (button) => {
    await features.studyHistory.selectCourse(button.dataset.id);
  });

  onAction(["toggle-course", "retry-course"], async (button, action) => {
    await features.studyHistory.toggleCourseFolder(button.dataset.id, action === "retry-course");
  });

  onAction("new-conversation", async (button) => {
    if (button.disabled) return;
    button.disabled = true;
    try { await features.studyHistory.createStudyConversation(button.dataset.id); }
    finally { button.disabled = false; }
  });

  onAction("select-conversation", async (button) => {
    await features.studyHistory.selectConversation(button.dataset.id, button.dataset.conversation);
  });

  onAction("rename-conversation", async (button) => {
    conversationEditor.begin(state, button, features.coreRender.render, () => $("conversationRename"));
  });

  onAction("cancel-conversation-name", async () => {
    state.renamingConversation = null; features.coreRender.render();
  });

  onAction("save-conversation-name", async (button) => {
    await conversationEditor.save(state, button, { api, input: () => $("conversationRename"), title: courseChats.title,
      current: features.studyHistory.currentStudyVisit(), refresh: features.studyHistory.refreshCourseConversations, render: features.coreRender.render });
  });

  onAction("save-prefs", async () => {
    clearTimeout(runtime.learningStyleTimer);
    await features.accountPreferences.captureLearningStyle().saver.flush();
    setToast(ui.text("偏好已保存。"));
    features.coreRender.render();
  });

  onAction("pick-chat-file", async () => {
    $("chatFile")?.click();
  });

  onAction("new-draft-submission", async () => {
    if (features.studyHistory.studySubmissionBlocked() || !studyDrafts.get(studyReplyKey())?.retryFiles) return;
    if (confirm(ui.text("保留当前草稿并改为新提问？下次发送可能重新消耗额度。"))) {
      features.studyComposer.rememberComposer(true);
      features.coreRender.render();
    }
  });

  onAction("dismiss-draft-files", async () => {
    const key = studyReplyKey();
    studyDrafts.set(key, { ...studyDrafts.get(key), reselect:false });
    features.coreRender.render();
  });

  onAction("remove-chat-file", async (button) => {
    state.uploadFiles.splice(Number(button.dataset.index), 1);
    features.coreRender.render();
  });

  onAction("quick-prompt", async (button) => {
    const input = $("chatInput");
    if (input) {
      input.value = button.dataset.prompt || ""; features.studyComposer.rememberComposer(true);
      studyComposer.resize();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });

  onAction("study-voice", async () => {
    return features.studyComposer.dictation.toggle();
  });

  onAction("cancel-voice", async () => {
    return features.studyComposer.dictation.cancel();
  });

  onAction("retry-voice", async () => {
    return features.studyComposer.dictation.retry();
  });

  onAction("send-chat", async () => {
    await features.studySend.sendStudyChat();
  });

  onAction("practice-explain", async (button, action) => {
    await features.studySend.sendStudyChat({ action: "explain", paperId: button.dataset.paper });
  });

  onAction("stop-chat", async () => {
    activeStudyReply()?.controller.abort();
  });

  onAction("study-task-supplement", async (button) => {
    const prompt = studyTasks?.supplement(button.dataset.job, state.messages), input = $("chatInput");
    if (prompt && input) {
      if (!input.value.includes(prompt)) input.value = [input.value.trim(), prompt].filter(Boolean).join("\n\n");
      features.studyComposer.rememberComposer(true);
      studyComposer.resize(); input.scrollIntoView({ block: "center" }); input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });

  onAction(["stop-study-task", "study-task-cancel", "study-task-retry"], async (button, action) => {
    if (action === "study-task-retry" && features.studyHistory.studySendBlocked()) return;
    const id = button.dataset.job || activeStudyTask()?.id;
    if (id) await studyTasks.action(id, action === "study-task-retry" ? "retry" : "cancel");
  });
};
