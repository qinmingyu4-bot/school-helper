"use strict";

window.StudyBridgeModules.studyReplies = function ({
  $, activeStudyReply, activeStudyTask, chatSpaces, classmateNotifications, esc, features, feedbackView,
  learningLoop, mobileNavigation, root, runtime, setToast, state, storageView, studyComposer, studyReplies,
  studyReplyKey, studyTasks, ui, usageView
}) {
  let nextStudyReplyId = 0;
  const replyPhases = {
    reading: "读取附件中", preparing: "整合课程资料中", thinking: "思考中",
    searching: "检索中", integrating: "整合中", writing: "正在回答", saving: "保存中"
  };

  function replyBodyHtml(message) {
    if (message.studyTask && studyTasks) return `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content || "", true)}</div>${studyTasks.html(message.studyTask)}`;
    const practice = features.studyWorkspace.practicePaperHtml(message);
    const content = practice || (message.content || message.pending ? `<div class="reply-content">${window.StudyBridgeMarkdown.render(message.content, true)}</div>` : "");
    const status = message.pending
      ? `<div class="reply-status" role="status"><span class="reply-spinner" aria-hidden="true"></span><span>${esc(ui.text(replyPhases[message.phase] || replyPhases.thinking))}</span></div>`
      : message.interrupted ? ui.markup('<div class="reply-notice" role="status">回复已中断，可重新提问。</div>') : "";
    return content + status + features.studyWorkspace.practiceDetailHtml(message);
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
    if (reply.assistant.studyJobId) { updateStudyTasks(); return; }
    if (state.page !== "study" || state.mode !== "student" || studyReplyKey() !== reply.key) return;
    if (!studyWorkspaceVisible()) { runtime.deferredStudyReply = reply; return; }
    const message = root.querySelector(`[data-reply-id="${reply.assistant.clientReplyId}"]`);
    const chat = root.querySelector(".study-workspace .chat-area");
    if (!message || !chat) return;
    const followLatest = chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48
      || (!reply.hasDisplayedText && Boolean(reply.assistant.content));
    const question = root.querySelector(`[data-reply-id="${reply.user.clientReplyId}"] > div`);
    if (question && reply.userNeedsRender) {
      question.innerHTML = features.studyWorkspace.userMessageBody(reply.user);
      reply.userNeedsRender = false;
    }
    message.setAttribute("aria-busy", String(Boolean(reply.assistant.pending)));
    const body = message.querySelector(":scope > div");
    let content = body.querySelector(".reply-content");
    if (!content) {
      body.insertAdjacentHTML("afterbegin", '<div class="reply-content"></div>');
      content = body.querySelector(".reply-content");
    }
    const paper = !reply.assistant.pending && reply.assistant.id && reply.assistant.content?.trimStart().startsWith(":::exam")
      ? features.studyWorkspace.practicePaperHtml(reply.assistant) : "";
    if (paper) content.outerHTML = paper;
    else window.StudyBridgeMarkdown.renderInto(content, reply.assistant.content, true);
    if (reply.assistant.content) reply.hasDisplayedText = true;
    const status = body.querySelector(".reply-status");
    if (reply.assistant.pending && status) status.lastElementChild.textContent = ui.text(replyPhases[reply.assistant.phase] || replyPhases.thinking);
    if (!reply.assistant.pending) {
      status?.remove();
      if (reply.assistant.practiceGrade && !body.querySelector(".practice-exam-detail"))
        body.insertAdjacentHTML("beforeend", features.studyWorkspace.practiceDetailHtml(reply.assistant));
      if (reply.assistant.interrupted && !body.querySelector(".reply-notice")) body.insertAdjacentHTML("beforeend", ui.markup('<div class="reply-notice" role="status">回复已中断，可重新提问。</div>'));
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
    send.disabled = state.busy || (!pending && features.studyComposer.dictation.active);
    if (!pending) features.studySummary.updateStudySummaryButton();
  }

  function updateStudyTasks() {
    if (!studyTasks || state.page !== "study" || state.mode !== "student") return;
    if (!studyWorkspaceVisible()) { runtime.deferredStudyTasks = true; return; }
    runtime.deferredStudyTasks = false;
    state.messages = studyTasks.mergeMessages(state.messages);
    features.studySummary.updateStudySummaryButton();
    const chat = root.querySelector(".study-workspace .chat-area"), source = window.StudyBridgeStudySource;
    const openSources = source?.openDisclosures(chat) || new Set();
    const follow = chat && !openSources.size && !source?.isOpen() && chat.scrollHeight - chat.clientHeight - chat.scrollTop < 48;
    for (const message of state.messages.filter((item) => item.role === "assistant" && item.studyTask)) {
      const node = root.querySelector(`[data-study-job="${message.studyJobId}"] > div`);
      if (!node) continue;
      const status = node.querySelector(".study-task-status"), reply = node.querySelector(".reply-content");
      if (!reply || !status) node.innerHTML = replyBodyHtml(message);
      else {
        if (node.dataset.taskRevision !== String(message.studyTask.revision))
          window.StudyBridgeMarkdown.renderInto(reply, message.content, true);
        status.outerHTML = studyTasks.html(message.studyTask);
      }
      node.dataset.taskRevision = String(message.studyTask.revision);
    }
    source?.restoreDisclosures(chat, openSources);
    if (follow) chat.scrollTop = chat.scrollHeight;
    const send = root.querySelector(".compose-row .send");
    if (send) {
      const task = activeStudyTask(), reply = activeStudyReply(), action = task ? "stop-study-task" : reply ? "stop-chat" : "send-chat";
      if (send.dataset.action !== action) send.innerHTML = features.studyComposer.sendButtonContent(Boolean(task || reply));
      send.disabled = state.busy || (!task && !reply && features.studyComposer.dictation.active);
      send.dataset.action = action; send.setAttribute("aria-label", ui.text(task || reply ? "停止生成" : "发送")); send.title = ui.text(task || reply ? "停止生成" : "发送");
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

  function mergeStudyReply(messages, reply) {
    if (!reply || (!reply.started && !reply.assistant.pending)) return messages;
    const ids = new Set([reply.user.id, reply.assistant.id].filter(Boolean));
    return messages.filter((message) => !ids.has(message.id)).concat(reply.user, reply.assistant);
  }

  async function sendStudyChat(practice = null) {
    if (!practice && features.studyComposer.dictation.active) return;
    if (state.busy || activeStudyReply() || activeStudyTask()) {
      if (practice) throw new Error(ui.text("请等待当前回复完成，再提交试卷。"));
      return;
    }
    if (!state.activeCourseId) throw new Error(ui.text("请先选择或新增课程，然后再提问。"));
    const input = $("chatInput");
    if (!practice) features.studyComposer.dictation.cancel();
    const text = practice ? ui.text(practice.action === "submit" ? "提交了模拟试卷。" : "请逐题详细解析这份模拟试卷。") : input?.value || "";
    const files = practice ? [] : [...state.uploadFiles];
    const references = practice ? [] : features.studyComposer.draftReferences();
    if (!text.trim() && !files.length && !references.length) throw new Error(ui.text("请输入问题或上传文件。"));
    const preferenceEditor = features.accountProfile.captureLearningStyle();
    const previewUrls = [];
    const previews = files.map((file) => {
      const image = /^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type);
      const url = image ? URL.createObjectURL(file) : null;
      if (url) previewUrls.push(url);
      return { name: file.name, kind: image ? "image" : "file", ...(url ? { url } : {}) };
    });
    const reply = {
      key: studyReplyKey(), userId: state.user.id, courseId: state.activeCourseId, conversationId: state.activeConversationId, mode: state.studyMode,
      thinkingEffort: features.studyComposer.studyThinkingEffort(), practice,
      controller: new AbortController(), frame: 0, started: false,
      user: { role: "user", content: text || (references.length ? "" : ui.text("请分析我上传的文件。")), fileReferences: references, clientReplyId: `question-${nextStudyReplyId + 1}`, attachments: previews },
      assistant: { role: "assistant", content: "", clientReplyId: `reply-${++nextStudyReplyId}`, pending: true, phase: files.length ? "reading" : "preparing" }
    };
    studyReplies.set(reply.key, reply);
    state.messages.push(reply.user, reply.assistant);
    if (!practice) {
      features.studyComposer.setDraftReferences([]);
      state.uploadFiles = [];
      if (input) input.value = "";
    }
    features.coreRender.render();
    const refreshFiles = () => {
      if (files.length && studyReplyKey() === reply.key) document.querySelector(".chat-file-library")?.refreshFiles?.();
    };
    let attempt;
    try {
      const attachments = await features.studyUploads.readFiles(files);
      if (!practice) {
        clearTimeout(runtime.learningStyleTimer);
        try { await preferenceEditor.saver.flush(); }
        catch { throw new Error(ui.text("偏好保存失败，尚未发送问题。请点击保存偏好后重试。")); }
        reply.learningStyle = preferenceEditor.saver.snapshot().draft;
      }
      reply.controller.signal.throwIfAborted();
      reply.assistant.phase = "preparing";
      scheduleStudyReply(reply);
      attempt = { path: `/api/courses/${reply.courseId}/chat`, method: "POST", userId: reply.userId, page: "study" };
      const response = await fetch(attempt.path, {
        method: "POST", credentials: "same-origin", signal: reply.controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ conversationId: reply.conversationId, message: text, fileNumbers: references.map(file => file.number), mode: reply.mode, attachments, learningStyle: reply.learningStyle, stream: true,
          thinkingEffort: reply.thinkingEffort,
          ...(practice ? { practice: { ...practice, ownerId: reply.userId, language: ui.getLanguage() } } : {}),
          background: !practice && Boolean(studyTasks), requestId: crypto.randomUUID() })
      });
      attempt.requestId = response.headers.get("x-request-id");
      attempt.stream = response.ok;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "UPLOAD_STORAGE_LIMIT" && data.storage && state.user?.id === reply.userId) storageView?.reject(data.storage);
        throw Object.assign(new Error(data.error ? ui.text(data.error) : ui.message`请求失败 (${response.status})`), { status: response.status, code: data.code });
      }
      let completed = false;
      if (!(response.headers.get("content-type") || "").includes("text/event-stream")) {
        // Keep compatibility with a server that has not yet received the update.
        const data = await response.json();
        refreshFiles();
        if (data.job && studyTasks) {
          Object.assign(reply.user, data.message); reply.userNeedsRender = true; reply.started = true;
          Object.assign(reply.assistant, { id: data.job.assistantId, studyJobId: data.job.id, studyTask: data.job, content: data.job.content, pending: false });
          studyTasks.accept({ userId: reply.userId, courseId: reply.courseId, conversationId: reply.conversationId }, data.job);
          if (studyReplyKey() === reply.key) features.coreRender.render();
          completed = true;
        } else {
          if (data.messages?.length !== 2) throw new Error(ui.text("没有收到完整回复，请重试。"));
          Object.assign(reply.user, data.messages[0]);
          reply.userNeedsRender = true;
          Object.assign(reply.assistant, data.messages[1]);
          reply.started = true;
          completed = true;
        }
      } else {
        await window.StudyBridgeChatStream.readEvents(response, ({ event, data }) => {
          const packet = JSON.parse(data);
          if (event === "start") {
            refreshFiles();
            Object.assign(reply.user, packet.message);
            reply.userNeedsRender = true;
            reply.started = true;
          }
          if (event === "status" && replyPhases[packet.phase]) reply.assistant.phase = packet.phase;
          if (event === "delta" && typeof packet.text === "string") {
            reply.assistant.content += packet.text;
            reply.assistant.phase = "writing";
          }
          if (event === "done" || event === "error") {
            if (packet.messages?.[0]) { Object.assign(reply.user, packet.messages[0]); reply.userNeedsRender = true; reply.started = true; }
            if (packet.messages?.[1]) Object.assign(reply.assistant, packet.messages[1]);
            if (event === "error") throw Object.assign(new Error(packet.error || ui.text("回复已中断，请重试。")), { status: packet.diagnosticStatus });
            completed = true;
            return false;
          }
          scheduleStudyReply(reply);
        });
      }
      if (!completed) throw new Error(ui.text("连接已中断，请重新提问。"));
    } catch (error) {
      if (!reply.started && references.length && state.user?.id === reply.userId) {
        const current = features.studyComposer.draftReferences(reply.key);
        features.studyComposer.setDraftReferences([...references.filter(file => !current.some(item => item.number === file.number)), ...current], reply.key);
      }
      if (reply.started) {
        reply.assistant.interrupted = true;
      } else if (studyReplyKey() === reply.key) {
        state.messages = state.messages.filter((message) => message !== reply.user && message !== reply.assistant);
        state.uploadFiles.unshift(...files);
        features.coreRender.render();
        if (!practice && $("chatInput") && !$("chatInput").value) $("chatInput").value = text;
        studyComposer.resize();
      }
      if (!reply.controller.signal.aborted && studyReplyKey() === reply.key) {
        if (attempt && error.code !== "UPLOAD_STORAGE_LIMIT") feedbackView.remember({ ...attempt, status: error.status || 0 });
        setToast(error.message);
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast">${esc(error.message)}</div>`);
      }
    } finally {
      void usageView.refresh(true);
      if (files.length && state.user?.id === reply.userId) void storageView?.refresh(true);
      reply.assistant.pending = false;
      studyReplies.delete(reply.key);
      clearTimeout(reply.renderTimer);
      reply.renderTimer = 0;
      cancelAnimationFrame(reply.frame);
      reply.frame = 0;
      updateStudyReply(reply);
      previewUrls.forEach((url) => URL.revokeObjectURL(url));
      // Before the server accepts a request there may be no reply bubble to patch.
      if (!reply.started && studyReplyKey() === reply.key) features.coreRender.render();
      if (reply.courseId !== chatSpaces.general.id && state.user?.id === reply.userId) {
        await features.studyHistory.refreshCourseConversations(reply.courseId).catch(() => {});
        if (state.page === "study") features.coreRender.render();
        if (!practice && !reply.assistant.interrupted && ["guided", "review", "preview", "cram"].includes(reply.mode) && studyReplyKey() === reply.key) learningLoop.offer("lesson");
      } else if (practice && state.page === "study" && studyReplyKey() === reply.key) features.coreRender.render();
    }
  }

  return {
    replyBodyHtml, studyWorkspaceVisible, resumeStudyWorkspace, updateStudyTasks, mergeStudyReply,
    sendStudyChat
  };
};
