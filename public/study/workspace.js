"use strict";

window.StudyBridgeModules.studyWorkspace = function ({
  $, activeStudyReply, chatSpaces, dailyChecklist, directAttachments, esc, features, isGeneralChat,
  practiceDrafts, state, studyReplyKey, ui
}) {
  function isStudyToolPreviewCurrent(dialog) {
    return state.user && state.page === "study" && state.mode === "student"
      && dialog.dataset.studyContext === studyReplyKey();
  }

  function openStudyToolPreview(button) {
    if (!state.user || state.page !== "study" || state.mode !== "student" || $("studyToolPreview")) return;
    const course = state.courses.find((item) => item.id === button.dataset.id);
    if (!course || course.id !== state.activeCourseId) return;

    const dialog = document.createElement("dialog");
    dialog.id = "studyToolPreview";
    dialog.className = "study-tool-preview";
    dialog.dataset.studyContext = studyReplyKey();
    dialog.setAttribute("aria-labelledby", "studyToolPreviewTitle");
    dialog.setAttribute("aria-describedby", "studyToolPreviewDescription");

    dialog.innerHTML = ui.html`
      <header class="dialog-heading">
        <h2 id="studyToolPreviewTitle">课堂笔记</h2>
      </header>
      <div class="dialog-body">
        <strong>${esc(course.name)}</strong>
        <p id="studyToolPreviewDescription">打开本课程的笔记，或新建笔记、批注资料。</p>
      </div>
      <form class="dialog-footer" method="dialog">
        <button type="submit" value="cancel" autofocus>取消</button>
        <button type="button" class="primary" data-action="open-course-notes" data-id="${esc(course.id)}">进入课堂笔记</button>
      </form>
    `;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  function studyPage() {
    const course = isGeneralChat() ? chatSpaces.general : state.courses.find((item) => item.id === state.activeCourseId);
    const conversation = state.courseConversations[state.activeCourseId]?.find((item) => item.id === state.activeConversationId);
    const courseName = isGeneralChat() ? ui.text(chatSpaces.general.name) : course?.name;
    const summary = features.studySummary.studySummaryButtonState();
    const chatTitle = conversation?.title || courseName || ui.text("请选择课程");
    return `
      <header class="page-header">
        <div class="study-heading-row">
          <div class="course-chat-heading">${!isGeneralChat() ? `<small>${esc(courseName || ui.text("请选择课程"))}${ui.text(" · 课程资料共享")}</small>` : ""}<h1 title="${esc(chatTitle)}">${esc(chatTitle)}</h1></div>
          ${dailyChecklist.entry(course?.id, { study: true })}
          ${course ? ui.html`<button type="button" class="study-actions-toggle" aria-controls="studyChatActions" aria-expanded="false" aria-label="对话操作" title="对话操作">···</button>` : ""}
        </div>
        ${course ? ui.html`<div id="studyChatActions" class="course-chat-actions">
          ${!isGeneralChat() ? ui.html`<button class="desktop-course-materials" type="button" data-action="show-course-materials" aria-haspopup="dialog">课程资料 <span data-material-count>${features.studyMaterials.courseMaterials().length}</span></button><button type="button" data-action="pick-course-file" aria-haspopup="dialog">上传资料</button><button data-action="learning-open">学习清单 · 练习</button><button data-action="preview-course-notes" data-id="${esc(course.id)}" aria-haspopup="dialog">课堂笔记</button><button data-action="new-conversation" data-id="${esc(course.id)}">＋ 新对话</button>${features.studyDirectory.courseHistoryPicker(course.id)}` : ""}
          <button type="button" data-action="summarize-study-chat" title="总结当前聊天并存入 SB Docs" aria-live="polite" aria-busy="${summary.pending}" ${summary.disabled ? "disabled" : ""}>${summary.label}</button>
        </div>` : ""}
      </header>
      ${features.scheduleUpcoming.upcomingBanner()}
      <section class="chat-area">
        <div class="messages" id="messages">
          ${state.studyHistoryError ? ui.html`<p class="course-chat-status" role="status">聊天记录暂时无法刷新，已显示的记录会保留。<button data-action="retry-study">重试加载</button></p>` : features.studyDirectory.studyHistoryPending() ? ui.html`<p class="course-chat-status" role="status">正在加载聊天记录…</p>` : ""}${features.studyDirectory.onboardingHtml()}${state.messages.length ? state.messages.map(messageHtml).join("") : features.studyDirectory.studyHistoryPending() || state.studyHistoryError ? "" : `<div class="message ai"><b>AI</b><div>${isGeneralChat() ? ui.text("你好，有什么想问的？") : ui.text("欢迎回来。先保存课程资料，然后问我预习、复习、deadline、作业要求或模拟考试。")}</div></div>`}
        </div>
      </section>
      ${features.studyComposer.composerHtml()}
      ${course && !isGeneralChat() ? features.studyMaterials.studyMaterialsDialogHtml() : ""}
    `;
  }

  function messageHtml(message) {
    const mine = message.role === "user";
    return `<div class="message ${mine ? "user" : "ai"}" ${!mine && message.studyJobId ? `data-study-job="${esc(message.studyJobId)}"` : ""} ${message.clientReplyId ? `data-reply-id="${esc(message.clientReplyId)}" aria-busy="${Boolean(message.pending)}"` : ""}><b>${mine ? ui.text("你") : "AI"}</b><div>${mine ? userMessageBody(message) : features.studyReplies.replyBodyHtml(message)}</div></div>`;
  }

  function userMessageBody(message) {
    return features.studyComposer.referenceChips(message.fileReferences) + features.coreText.formatText(message.displayText ?? message.content) + window.StudyBridgeChatAttachments.render(message.attachments);
  }

  function showChatImage(url, name) {
    if (!window.StudyBridgeChatAttachments.isPreviewUrl(url) && !directAttachments.isUrl(url)) return;
    const dialog = document.createElement("dialog");
    dialog.className = "chat-image-dialog";
    dialog.setAttribute("aria-label", ui.text("图片预览"));
    const download = directAttachments.isUrl(url)
      ? `<a class="dm-image-download" href="${esc(url)}&amp;download=1" download>${ui.message`下载 ${ui.text("图片")}`}</a>` : "";
    dialog.innerHTML = ui.html`<header><strong>${esc(name || ui.text("图片"))}</strong>${download}<button type="button" aria-label="关闭图片预览">关闭</button></header><div class="chat-image-body"><img src="${esc(url)}" alt="${esc(name || ui.text("图片"))}"><p role="status"></p></div>`;
    dialog.querySelector("button").addEventListener("click", () => dialog.close());
    dialog.querySelector("img").addEventListener("error", () => { dialog.querySelector("p").textContent = ui.text("图片暂时无法加载，请重新登录或稍后重试。"); });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  function practiceDraftKey(paperId) {
    return "studybridge.practice." + JSON.stringify([studyReplyKey(), paperId]);
  }

  function practiceDraft(paperId) {
    const key = practiceDraftKey(paperId);
    if (practiceDrafts.has(key)) return practiceDrafts.get(key);
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
    } catch { /* Drafts still survive navigation in this tab. */ }
    return {};
  }

  function savePracticeDraft(paperId, answers) {
    const key = practiceDraftKey(paperId);
    practiceDrafts.set(key, answers);
    try { sessionStorage.setItem(key, JSON.stringify(answers)); } catch { /* Keep the in-memory draft. */ }
  }

  function practicePaperHtml(message) {
    const paperId = message.id;
    if (!paperId || message.pending || message.interrupted || !/^\s*:::exam(?:[ \t]*\r?\n|$)/.test(message.content || "")) return "";
    const grade = state.messages.findLast(item => item.practiceGrade?.paperId === paperId && !item.interrupted);
    const pending = activeStudyReply()?.practice?.paperId === paperId;
    const attempt = grade && state.messages.find(item => item.id === grade.practiceGrade.attemptId);
    const answers = attempt?.practiceAttempt?.answers || practiceDraft(paperId);
    const html = window.StudyBridgeMarkdown.renderPractice(message.content, { answers, locked: Boolean(grade || pending) });
    if (!html) return "";
    const label = grade ? "试卷已提交" : pending ? "正在批改试卷…" : "提交试卷";
    return '<form class="reply-content practice-exam" data-practice-paper="' + esc(paperId) + '">' + html +
      '<div class="practice-exam-actions"><button type="submit"' + (grade || pending ? " disabled" : "") + ">" + esc(ui.text(label)) +
      '</button><span role="status" data-practice-status></span></div></form>';
  }

  function practiceDetailHtml(message) {
    const paperId = message.practiceGrade?.paperId;
    if (!paperId || message.pending || message.interrupted) return "";
    const pending = activeStudyReply()?.practice?.action === "explain" && activeStudyReply().practice.paperId === paperId;
    const reviewed = state.messages.some(item => item.practiceReview?.gradeId === message.id && !item.interrupted);
    const label = reviewed ? "已生成逐题详解" : pending ? "正在生成逐题详解…" : "查看逐题详解";
    return '<button type="button" class="practice-exam-detail" data-action="practice-explain" data-paper="' + esc(paperId) + '"' +
      (pending || reviewed ? " disabled" : "") + ">" + esc(ui.text(label)) + "</button>";
  }

  return {
    isStudyToolPreviewCurrent, openStudyToolPreview, studyPage, userMessageBody, showChatImage, practiceDraft,
    savePracticeDraft, practicePaperHtml, practiceDetailHtml
  };
};
