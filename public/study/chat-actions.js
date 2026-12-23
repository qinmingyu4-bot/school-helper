"use strict";

window.StudyBridgeModules.studyChatActions = function ({
  $, activeStudyReply, activeStudyTask, features, onAction, state, studyComposer, studyTasks
}) {
  onAction("pick-chat-file", async (button) => {
    $("chatFile")?.click();
    return;
  });

  onAction("remove-file-reference", async (button) => {
    features.studyComposer.setDraftReferences(features.studyComposer.draftReferences().filter(file => file.number !== Number(button.dataset.number)));
    features.coreRender.render();
    $("chatInput")?.focus();
    return;
  });

  onAction("remove-chat-file", async (button) => {
    state.uploadFiles.splice(Number(button.dataset.index), 1);
    features.coreRender.render();
    return;
  });

  onAction("quick-prompt", async (button) => {
    const input = $("chatInput");
    if (input) {
      input.value = button.dataset.prompt || "";
      studyComposer.resize();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    return;
  });

  onAction("study-voice", async (button) => {
    return features.studyComposer.dictation.toggle();
  });

  onAction("cancel-voice", async (button) => {
    return features.studyComposer.dictation.cancel();
  });

  onAction("retry-voice", async (button) => {
    return features.studyComposer.dictation.retry();
  });

  onAction("send-chat", async (button) => {
    await features.studyReplies.sendStudyChat();
    return;
  });

  onAction("practice-explain", async (button, action) => {
    await features.studyReplies.sendStudyChat({ action: "explain", paperId: button.dataset.paper });
    return;
  });

  onAction("stop-chat", async (button) => {
    activeStudyReply()?.controller.abort();
    return;
  });

  onAction("study-task-supplement", async (button) => {
    const prompt = studyTasks?.supplement(button.dataset.job, state.messages), input = $("chatInput");
    if (prompt && input) {
      if (!input.value.includes(prompt)) input.value = [input.value.trim(), prompt].filter(Boolean).join("\n\n");
      studyComposer.resize(); input.scrollIntoView({ block: "center" }); input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    return;
  });

  onAction(["stop-study-task", "study-task-cancel", "study-task-retry"], async (button, action) => {
    const id = button.dataset.job || activeStudyTask()?.id;
    if (id) await studyTasks.action(id, action === "study-task-retry" ? "retry" : "cancel");
    return;
  });
};
