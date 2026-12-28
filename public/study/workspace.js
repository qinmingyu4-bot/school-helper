"use strict";

window.StudyBridgeModules.studyWorkspace = function ({
  $, chatSpaces, dailyChecklist, esc, features, isGeneralChat, state, studyReplyKey, ui
}) {
  function isStudyToolPreviewCurrent(dialog) {
    return state.user && state.page === "study" && state.mode === "student"
      && dialog.dataset.studyContext === studyReplyKey();
  }

  function openStudyToolPreview(button) {
    if (!state.user || state.page !== "study" || state.mode !== "student" || $("studyToolPreview")) return;
    const checklist = button.dataset.action === "preview-daily-checklist";
    const course = state.courses.find((item) => item.id === button.dataset.id);
    if (!checklist && (!course || course.id !== state.activeCourseId)) return;

    const dialog = document.createElement("dialog");
    dialog.id = "studyToolPreview";
    dialog.className = "study-tool-preview";
    dialog.dataset.studyContext = studyReplyKey();
    dialog.setAttribute("aria-labelledby", "studyToolPreviewTitle");
    dialog.setAttribute("aria-describedby", "studyToolPreviewDescription");

    const { tasks, events, done } = checklist ? dailyChecklist.model(state.scheduleItems) : {};
    const summary = checklist
      ? tasks.length || events.length
        ? ui.message`待完成 ${tasks.length - done} 项 · 今日活动 ${events.length} 项`
        : ui.text("查看今天的待办和活动。")
      : ui.text("打开本课程的笔记，或新建笔记、批注资料。");
    const rows = checklist ? tasks.filter((item) => !item.completedAt).slice(0, 3) : [];
    dialog.innerHTML = ui.html`
      <header class="dialog-heading">
        <h2 id="studyToolPreviewTitle">${ui.text(checklist ? "今日清单" : "课堂笔记")}</h2>
      </header>
      <div class="dialog-body">
        ${course ? `<strong>${esc(course.name)}</strong>` : ""}
        <p id="studyToolPreviewDescription">${esc(summary)}</p>
        ${rows.length ? `<ul>${rows.map((item) => `<li>${esc(item.title)}</li>`).join("")}</ul>` : ""}
      </div>
      <form class="dialog-footer" method="dialog">
        <button type="submit" value="cancel" autofocus>取消</button>
        ${checklist
          ? ui.html`<button type="button" class="primary" data-action="daily-open" data-course="${esc(button.dataset.course || "")}">打开今日清单</button>`
          : ui.html`<button type="button" class="primary" data-action="open-course-notes" data-id="${esc(course.id)}">进入课堂笔记</button>`}
      </form>
    `;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  function studyChatTitle(courseName) {
    const conversation = state.courseConversations[state.activeCourseId]?.find((item) => item.id === state.activeConversationId);
    return conversation?.title || courseName || ui.text("请选择课程");
  }

  function studyPage() {
    const course = isGeneralChat() ? chatSpaces.general : state.courses.find((item) => item.id === state.activeCourseId);
    const courseName = isGeneralChat() ? ui.text(chatSpaces.general.name) : course?.name;
    const summary = features.studySummary.studySummaryButtonState();
    const chatTitle = studyChatTitle(courseName);
    return `
      <header class="page-header">
        <div class="study-heading-row">
          <div class="course-chat-heading">${!isGeneralChat() ? `<small>${esc(courseName || ui.text("请选择课程"))}${ui.text(" · 课程资料共享")}</small>` : ""}<h1 title="${esc(chatTitle)}">${esc(chatTitle)}</h1></div>
          ${!isGeneralChat() && state.activeCourseId ? ui.html`<button class="mobile-course-materials" type="button" data-action="show-course-materials" aria-haspopup="dialog">课程资料</button>` : ""}
          ${dailyChecklist.entry(course?.id, { study: true })}
          ${course ? ui.html`<button type="button" class="study-actions-toggle" aria-controls="studyChatActions" aria-expanded="false" aria-label="对话操作" title="对话操作">···</button>` : ""}
        </div>
        ${course ? ui.html`<div id="studyChatActions" class="course-chat-actions">
          ${!isGeneralChat() ? ui.html`<button class="desktop-course-materials" type="button" data-action="show-course-materials" aria-haspopup="dialog">课程资料 <span data-material-count>${features.studyMaterials.courseMaterials().length}</span></button><button type="button" data-action="pick-course-file" aria-haspopup="dialog">上传资料</button><button data-action="learning-open">学习清单 · 练习</button><button data-action="preview-course-notes" aria-haspopup="dialog" data-id="${esc(course.id)}">课堂笔记</button><button data-action="new-conversation" data-id="${esc(course.id)}">＋ 新对话</button>${features.studyDirectory.courseHistoryPicker(course.id)}` : ""}
          <button type="button" data-action="study-transcript" aria-haspopup="dialog" ${state.activeConversationId ? "" : "disabled"}>${ui.getLanguage() === "en" ? "Find & export" : "查找与导出"}</button>
          <button type="button" data-action="summarize-study-chat" title="总结当前聊天并存入 SB Docs" aria-live="polite" aria-busy="${summary.pending}" ${summary.disabled ? "disabled" : ""}>${summary.label}</button>
          <button type="button" data-action="study-open-docs">SB Docs</button>
        </div>` : ""}
      </header>
      ${features.scheduleUpcoming.upcomingBanner()}
      <section class="chat-area">
        <div class="messages" id="messages">
          ${features.studyHistory.olderStudyControl()}
          ${state.studyHistoryError ? ui.html`<p class="course-chat-status" role="status">聊天记录暂时无法刷新，已显示的记录会保留。<button data-action="retry-study">重试加载</button></p>` : features.studyDirectory.studyHistoryPending() ? ui.html`<p class="course-chat-status" role="status">正在加载聊天记录…</p>` : ""}${features.studyDirectory.onboardingHtml()}${state.messages.length ? state.messages.map(features.studyReplies.messageHtml).join("") : features.studyDirectory.studyHistoryPending() || state.studyHistoryError ? "" : `<div class="message ai"><b>AI</b><div>${isGeneralChat() ? ui.text("你好，有什么想问的？") : ui.text("欢迎回来。先保存课程资料，然后问我预习、复习、deadline、作业要求或模拟考试。")}</div></div>`}
        </div>
      </section>
      ${features.studyComposer.composerHtml()}
      ${course && !isGeneralChat() ? features.studyMaterials.studyMaterialsDialogHtml() : ""}
    `;
  }

  return {
    isStudyToolPreviewCurrent, openStudyToolPreview, studyChatTitle, studyPage
  };
};
