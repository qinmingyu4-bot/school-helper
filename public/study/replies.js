"use strict";

window.StudyBridgeModules.studyReplies = function ({
  activeStudyReply, activeStudyTask, classmateNotifications, directAttachments, esc, features,
  mobileNavigation, practiceDrafts, replyPhases, root, runtime, state, studyComposer, studyReplyKey,
  studyTasks, ui
}) {
  root.addEventListener("input", event => {
    const field = event.target, paperId = field.form?.dataset.practicePaper;
    if (!paperId || !/^q[1-9]\d{0,2}$/.test(field.name)) return;
    savePracticeDraft(paperId, { ...practiceDraft(paperId), [field.name.slice(1)]: field.value });
    field.form.querySelector("[data-practice-status]").textContent = "";
  });
  root.addEventListener("submit", event => {
    const form = event.target, paperId = form.dataset.practicePaper;
    if (!paperId) return;
    event.preventDefault();
    if (form.querySelector('button[type="submit"]').disabled) return;
    const status = form.querySelector("[data-practice-status]");
    const answers = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name.slice(1), String(value).trim()]).filter(([, value]) => value));
    if (!Object.keys(answers).length) {
      status.textContent = ui.text("请至少完成一道题再提交。");
      return;
    }
    savePracticeDraft(paperId, answers);
    void features.studySend.sendStudyChat({ action: "submit", paperId, answers }).catch(error => {
      if (form.isConnected) status.textContent = error.message;
    });
  });

  function messageHtml(message) {
    const mine = message.role === "user";
    return `<div class="message ${mine ? "user" : "ai"}" ${!mine && message.studyJobId ? `data-study-job="${esc(message.studyJobId)}"` : ""} ${message.clientReplyId ? `data-reply-id="${esc(message.clientReplyId)}" aria-busy="${Boolean(message.pending)}"` : ""}><b>${mine ? ui.text("你") : "AI"}</b><div>${mine ? userMessageBody(message) : replyBodyHtml(message)}</div></div>`;
  }

  function userMessageBody(message) {
    return features.coreText.formatText(message.displayText ?? message.content) + window.StudyBridgeChatAttachments.render(message.attachments);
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

  // Only the currently mounted chat. A pending action or a failed poll can change
  // the status independently of the server revision, including on older servers.
  const studyTaskViews = new Map();
  function interruptedReplyHtml(message) {
    const fallback = ui.text("回复可能不完整。请先查看原对话的最新记录，避免重复提交。");
    const text = window.StudyBridgeRequestDiagnostics.describe(message, fallback, ui.getLanguage());
    return `<div class="reply-notice" role="status">${esc(text)}</div>`;
  }
  function replyBodyHtml(message) {
    if (message.studyTask && studyTasks) {
      const status = studyTasks.html(message.studyTask);
      studyTaskViews.set(message.studyJobId, { content: message.content, status });
      return `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content || "", true)}</div>${status}`;
    }
    const practice = practicePaperHtml(message);
    const content = practice || (message.content || message.pending ? `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content, true)}</div>` : "");
    const status = message.pending
      ? `<div class="reply-status" role="status"><span class="reply-spinner" aria-hidden="true"></span><span>${esc(ui.text(replyPhases[message.phase] || replyPhases.thinking))}</span></div>`
      : message.interrupted ? interruptedReplyHtml(message) : "";
    return content + status + practiceDetailHtml(message);
  }

  function studyWorkspaceVisible() {
    const { active, view, panel } = mobileNavigation.snapshot();
    return state.page === "study" && state.mode === "student" && (!active || view === "page" && !panel);
  }

  function resumeStudyWorkspace() {
    classmateNotifications.reconcileToast();
    if (state.page === "classmates") requestAnimationFrame(features.classmatesLive.acknowledgeClassmateRead);
    if (!studyWorkspaceVisible()) return;
    const reply = runtime.deferredStudyReply;
    runtime.deferredStudyReply = null;
    if (reply) updateStudyReply(reply);
    if (runtime.deferredStudyTasks) updateStudyTasks();
    studyComposer.resize();
  }

  function updateStudyReply(reply) {
    if (state.page !== "study" || state.mode !== "student" || studyReplyKey() !== reply.key) return;
    if (!studyWorkspaceVisible()) { runtime.deferredStudyReply = reply; return; }
    const message = root.querySelector(`[data-reply-id="${reply.assistant.clientReplyId}"]`);
    const chat = root.querySelector(".study-workspace .chat-area");
    // A saved task may already have replaced its temporary reply.
    if (!chat || (!message && !reply.assistant.studyJobId)) return;
    const followLatest = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48
      || (!reply.hasDisplayedText && Boolean(reply.assistant.content));
    const question = root.querySelector(`[data-reply-id="${reply.user.clientReplyId}"] > div`);
    if (question && reply.userNeedsRender) {
      question.innerHTML = userMessageBody(reply.user);
      reply.userNeedsRender = false;
    }
    if (reply.assistant.studyJobId) { updateStudyTasks(); return; }
    message.setAttribute("aria-busy", String(Boolean(reply.assistant.pending)));
    const body = message.querySelector(":scope > div");
    let content = body.querySelector(".reply-content");
    if (!content) {
      body.insertAdjacentHTML("afterbegin", '<div class="reply-content"></div>');
      content = body.querySelector(".reply-content");
    }
    const paper = !reply.assistant.pending && reply.assistant.id && reply.assistant.content?.trimStart().startsWith(":::exam")
      ? practicePaperHtml(reply.assistant) : "";
    if (paper) content.outerHTML = paper;
    else window.StudyBridgeMarkdown.renderInto(content, reply.assistant.content, true);
    if (reply.assistant.content) reply.hasDisplayedText = true;
    const status = body.querySelector(".reply-status");
    if (reply.assistant.pending && status) status.lastElementChild.textContent = ui.text(replyPhases[reply.assistant.phase] || replyPhases.thinking);
    if (!reply.assistant.pending) {
      status?.remove();
      if (reply.assistant.practiceGrade && !body.querySelector(".practice-exam-detail"))
        body.insertAdjacentHTML("beforeend", practiceDetailHtml(reply.assistant));
      if (reply.assistant.interrupted && !body.querySelector(".reply-notice")) body.insertAdjacentHTML("beforeend", interruptedReplyHtml(reply.assistant));
    }
    if (followLatest) chat.scrollTop = chat.scrollHeight;
    const send = root.querySelector(".compose-row .send");
    const pending = Boolean(activeStudyReply());
    const action = pending ? "stop-chat" : "send-chat";
    // Preserve the spinner node across streamed text updates so its animation
    // does not restart with every incoming token.
    if (send.dataset.action !== action) send.innerHTML = features.studyComposer.sendButtonContent(pending);
    send.dataset.action = action;
    send.title = pending ? ui.message`${ui.text(replyPhases[activeStudyReply()?.assistant.phase] || "正在生成")}，点击停止` : ui.text("发送");
    send.setAttribute("aria-label", pending ? ui.text("停止生成") : ui.text("发送"));
    send.disabled = features.studyHistory.studySendBlocked() || (!pending && features.studyComposer.dictation.active);
    if (!pending) features.studySummary.updateStudySummaryButton();
  }

  function updateStudyTasks() {
    if (!studyTasks || state.page !== "study" || state.mode !== "student") return;
    if (!studyWorkspaceVisible()) { runtime.deferredStudyTasks = true; return; }
    runtime.deferredStudyTasks = false;
    state.messages = studyTasks.mergeMessages(state.messages);
    features.studySummary.updateStudySummaryButton();
    const chat = root.querySelector(".study-workspace .chat-area"), source = window.StudyBridgeStudySource;
    if (!chat) return;
    const openSources = source?.openDisclosures(chat) || new Set();
    const follow = !openSources.size && !source?.isOpen() && chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48;
    let changed = false;
    for (const message of state.messages) {
      if (message.role !== "assistant" || !message.studyTask) continue;
      const { studyJobId, clientReplyId, content } = message;
      const previous = studyTaskViews.get(studyJobId);
      const status = studyTasks.html(message.studyTask);
      if (previous && previous.content === content && previous.status === status) continue;
      // The first acknowledgement upgrades the existing placeholder in place.
      const row = (clientReplyId && chat.querySelector(`[data-reply-id="${CSS.escape(clientReplyId)}"]`))
        || chat.querySelector(`[data-study-job="${CSS.escape(studyJobId)}"]`);
      const node = row?.querySelector(":scope > div");
      if (!node) continue;
      const progress = node.querySelector(".study-task-status"), reply = node.querySelector(".reply-content");
      if (!progress || !reply) {
        row.dataset.studyJob = studyJobId;
        row.setAttribute("aria-busy", "false");
        node.innerHTML = replyBodyHtml(message);
      } else {
        if (previous?.content !== content) window.StudyBridgeMarkdown.renderInto(reply, content, true);
        if (previous?.status !== status) progress.outerHTML = status;
        studyTaskViews.set(studyJobId, { content, status });
      }
      changed = true;
    }
    if (changed) {
      source?.restoreDisclosures(chat, openSources);
      if (follow) chat.scrollTop = chat.scrollHeight;
    }
    const send = root.querySelector(".compose-row .send");
    if (send) {
      const task = activeStudyTask(), reply = activeStudyReply(), action = task ? "stop-study-task" : reply ? "stop-chat" : "send-chat";
      if (send.dataset.action !== action) {
        send.innerHTML = features.studyComposer.sendButtonContent(Boolean(task || reply));
        send.dataset.action = action;
        send.title = ui.text(task || reply ? "停止生成" : "发送");
        send.setAttribute("aria-label", send.title);
      }
      const disabled = features.studyHistory.studySendBlocked() || (!task && !reply && features.studyComposer.dictation.active);
      if (send.disabled !== disabled) send.disabled = disabled;
    }
  }

  function scheduleStudyReply(reply) {
    if (!studyWorkspaceVisible()) { updateStudyReply(reply); return; }
    if (reply.frame || reply.renderTimer) return;
    // Coalesce network bursts without changing the accumulated answer. Leave
    // time for typing/scrolling between paints, especially on slower devices.
    const delay = Math.max(0, (reply.lastPaintAt || 0) + 80 - performance.now());
    reply.renderTimer = setTimeout(() => {
      reply.renderTimer = 0;
      reply.frame = requestAnimationFrame(() => {
        reply.frame = 0;
        updateStudyReply(reply);
        reply.lastPaintAt = performance.now();
      });
    }, delay);
  }

  // A return to this chat can read the saved question and answer before the POST
  // acknowledges them. Drop only the matching placeholder, never a repeated prompt.
  function reconcileStudyRows(messages, reply) {
    return messages.filter(row => {
      if ((row !== reply.user && row !== reply.assistant) || !row.id) return true;
      return !messages.some(saved => saved !== row && saved.role === row.role && saved.id === row.id);
    });
  }

  function acceptStudyJob(reply, job) {
    if (state.user?.id !== reply.userId) return;
    const saved = features.studyHistory.studyHistoryCache.get(reply.key);
    if (saved) saved.messages = reconcileStudyRows(saved.messages, reply);
    if (studyReplyKey() !== reply.key) return;
    let observed;
    if (state.studyHistoryKey === reply.key) {
      const previous = state.messages;
      state.messages = reconcileStudyRows(previous, reply);
      if (state.page === "study" && state.mode === "student" && previous.length !== state.messages.length) {
        for (const row of [reply.user, reply.assistant]) {
          if (row.clientReplyId && previous.includes(row) && !state.messages.includes(row)) {
            root.querySelector(`#messages [data-reply-id="${CSS.escape(row.clientReplyId)}"]`)?.remove();
          }
        }
      }
      observed = state.messages.find(row => row.role === "assistant" && row.studyJobId === job.id)?.studyTask;
    }
    studyTasks.accept({ userId: reply.userId, courseId: reply.courseId, conversationId: reply.conversationId }, job, observed);
  }

  function mergeStudyReply(messages, reply) {
    if (!reply || (!reply.started && !reply.assistant.pending)) return messages;
    if (reply.assistant.studyJobId) return reconcileStudyRows(messages.concat(reply.user, reply.assistant), reply);
    const ids = new Set([reply.user.id, reply.assistant.id].filter(Boolean));
    return messages.filter((message) => !ids.has(message.id)).concat(reply.user, reply.assistant);
  }

  return {
    acceptStudyJob, mergeStudyReply, messageHtml, resumeStudyWorkspace,
    scheduleStudyReply, showChatImage, studyTaskViews, studyWorkspaceVisible, updateStudyReply,
    updateStudyTasks
  };
};
