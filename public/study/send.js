"use strict";

window.StudyBridgeModules.studySend = function ({
  $, chatSpaces, esc, features, feedbackView, learningLoop, replyPhases, root, runtime, setToast, state,
  storageView, studyDrafts, studyReplies, studyReplyKey, studyTasks, ui, usageView
}) {
  async function sendStudyChat(practice = null) {
    if (!practice && features.studyComposer.dictation.active) return;
    if (features.studyHistory.studySubmissionBlocked()) {
      if (practice) throw new Error(ui.text("请等待当前回复完成，再提交试卷。"));
      return;
    }
    if (!state.activeCourseId) throw new Error(ui.text("请先选择或新增课程，然后再提问。"));
    const input = $("chatInput");
    if (!practice) features.studyComposer.dictation.cancel();
    const text = practice ? ui.text(practice.action === "submit" ? "提交了模拟试卷。" : "请逐题详细解析这份模拟试卷。") : input?.value || "";
    const files = practice ? [] : [...state.uploadFiles];
    if (!practice && studyDrafts.get(studyReplyKey())?.retryFiles > files.length) {
      throw new Error(ui.text("请先选齐原附件，或改为新提问。"));
    }
    if (!text.trim() && !files.length) throw new Error(ui.text("请输入问题或上传文件。"));
    const preferenceEditor = features.accountPreferences.captureLearningStyle();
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
      user: { role: "user", content: text || ui.text("请分析我上传的文件。"), clientReplyId: `question-${runtime.nextStudyReplyId + 1}`, attachments: previews },
      assistant: { role: "assistant", content: "", clientReplyId: `reply-${++runtime.nextStudyReplyId}`, pending: true, phase: files.length ? "reading" : "preparing" }
    };
    const viewingReply = () => state.page === "study" && state.mode === "student" && studyReplyKey() === reply.key;
    const submission = !practice && studyDrafts.begin(reply.key, text, files,
      Boolean(studyTasks) && reply.courseId !== chatSpaces.general.id);
    function markAccepted() {
      reply.started = true;
      studyDrafts.finish(reply.key, submission, true);
    }
    studyReplies.set(reply.key, reply);
    state.messages.push(reply.user, reply.assistant);
    if (!practice) {
      state.uploadFiles = [];
      if (input) input.value = "";
    }
    features.coreRender.render();
    const refreshFiles = () => {
      if (files.length && studyReplyKey() === reply.key) document.querySelector(".chat-file-library")?.refreshFiles?.();
    };
    function checkSender() {
      reply.controller.signal.throwIfAborted();
      if (state.user?.id !== reply.userId) throw new Error(ui.text("登录状态已变更，请重新登录。"));
    }
    let attempt;
    try {
      const attachments = await features.studyUploads.readFiles(files);
      checkSender();
      if (!practice) {
        clearTimeout(runtime.learningStyleTimer);
        try { await preferenceEditor.saver.flush(); }
        catch { throw new Error(ui.text("偏好保存失败，尚未发送问题。请点击保存偏好后重试。")); }
        checkSender();
        reply.learningStyle = preferenceEditor.saver.snapshot().draft;
      }
      reply.assistant.phase = "preparing";
      features.studyReplies.scheduleStudyReply(reply);
      attempt = { path: `/api/courses/${reply.courseId}/chat`, method: "POST", userId: reply.userId, page: "study" };
      const diagnostics = window.StudyBridgeRequestDiagnostics;
      await diagnostics.request(fetch, attempt.path, {
        method: "POST", credentials: "same-origin", signal: reply.controller.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ conversationId: reply.conversationId, message: text, mode: reply.mode, attachments, learningStyle: reply.learningStyle, stream: true,
          thinkingEffort: reply.thinkingEffort,
          ...(practice ? { practice: { ...practice, ownerId: reply.userId, language: ui.getLanguage() } } : {}),
          ...(submission?.retryFiles && submission.unconfirmed ? { retryAttachments: true } : {}),
          background: !practice && Boolean(studyTasks), requestId: submission?.requestId || diagnostics.randomUUID() })
      }, { attempt, language: ui.getLanguage(), text: ui.text, read: readStudyResponse });
      if (!reply.started) markAccepted();

      async function readStudyResponse(response) {
        let completed = false;
        if (!attempt.stream) {
          // Keep compatibility with a server that has not yet received the update.
          const data = await response.json();
          refreshFiles();
          if (data.job && studyTasks) {
            Object.assign(reply.user, data.message); reply.userNeedsRender = true; markAccepted();
            Object.assign(reply.assistant, { id: data.job.assistantId, studyJobId: data.job.id, studyTask: data.job, content: data.job.content, pending: false });
            features.studyReplies.acceptStudyJob(reply, data.job);
            completed = true;
          } else {
            if (data.messages?.length !== 2) throw new Error(ui.text("没有收到完整回复，请重试。"));
            Object.assign(reply.user, data.messages[0]);
            reply.userNeedsRender = true;
            Object.assign(reply.assistant, data.messages[1]);
            markAccepted();
            completed = true;
          }
        } else {
          await window.StudyBridgeChatStream.readEvents(response, ({ event, data }) => {
            const packet = JSON.parse(data);
            if (event === "start") {
              refreshFiles();
              Object.assign(reply.user, packet.message);
              reply.userNeedsRender = true;
              markAccepted();
            }
            if (event === "status" && replyPhases[packet.phase]) reply.assistant.phase = packet.phase;
            if (event === "delta" && typeof packet.text === "string") {
              reply.assistant.content += packet.text;
              reply.assistant.phase = "writing";
            }
            if (event === "done" || event === "error") {
              if (packet.messages?.[0]) { Object.assign(reply.user, packet.messages[0]); reply.userNeedsRender = true; markAccepted(); }
              if (packet.messages?.[1]) Object.assign(reply.assistant, packet.messages[1]);
              if (event === "error") throw diagnostics.streamError(packet, ui.text("回复中断，请先检查对话记录。"));
              completed = true;
              return false;
            }
            features.studyReplies.scheduleStudyReply(reply);
          });
        }
        if (!completed) throw diagnostics.streamError({ reason: "connection_interrupted" }, ui.text("连接已中断，请先检查对话记录。"));
      }
    } catch (error) {
      // The server may have completed a background set before its 202 was lost.
      const uncertain = Boolean(attempt && (!error.status || error.status >= 500));
      const restoreDraft = studyDrafts.finish(reply.key, submission, reply.started, uncertain);
      if (error.code === "UPLOAD_STORAGE_LIMIT" && error.storage && state.user?.id === reply.userId) storageView?.reject(error.storage);
      if (reply.started) {
        reply.assistant.interrupted = true;
        if (error.traceId) {
          reply.assistant.traceId = error.traceId;
          reply.assistant.reason = error.reason;
          reply.assistant.entryOnly = error.entryOnly;
        }
      } else {
        features.studyHistory.discardUnsentStudyRows(reply);
        // Only an unchanged ticket can restore the original draft and its files.
        if (restoreDraft && studyReplyKey() === reply.key) {
          state.uploadFiles = [...files];
          const field = viewingReply() && $("chatInput");
          if (field?.dataset?.draftKey === reply.key) field.value = text;
        }
      }
      if (!reply.controller.signal.aborted && viewingReply()) {
        if (attempt && error.code !== "UPLOAD_STORAGE_LIMIT") feedbackView.remember({ ...attempt, status: error.status || 0 });
        setToast(error.message);
        root.querySelector(".toast")?.remove();
        root.insertAdjacentHTML("beforeend", `<div class="toast">${esc(error.message)}</div>`);
      }
    } finally {
      // A lost response can still mean a committed write. Local preparation failures cannot.
      const refresh = attempt && state.user?.id === reply.userId;
      if (refresh) {
        void usageView.refresh(true);
        if (files.length) void storageView?.refresh(true);
      }
      reply.assistant.pending = false;
      studyReplies.delete(reply.key);
      clearTimeout(reply.renderTimer);
      reply.renderTimer = 0;
      cancelAnimationFrame(reply.frame);
      reply.frame = 0;
      features.studyReplies.updateStudyReply(reply);
      previewUrls.forEach((url) => URL.revokeObjectURL(url));
      // Before the server accepts a request there may be no reply bubble to patch.
      if (!reply.started && viewingReply()) features.coreRender.render();
      if (refresh && reply.courseId !== chatSpaces.general.id) {
        await features.studyHistory.refreshCourseConversations(reply.courseId).catch(() => {});
        if (state.user?.id === reply.userId && state.page === "study") {
          if (reply.started && !reply.assistant.studyJobId && viewingReply()) features.coreRender.render();
          else features.studyDirectory.updateStudyCourseDirectory(reply.courseId);
        }
        if (reply.started && !practice && !reply.assistant.interrupted && ["guided", "review", "preview", "cram"].includes(reply.mode) && viewingReply()) learningLoop.offer("lesson");
      } else if (practice && reply.started && viewingReply()) features.coreRender.render();
    }
  }

  return {
    sendStudyChat
  };
};
