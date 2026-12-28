"use strict";
const trace = require("./request-trace");
const { placeNotice } = require("./study-scope");
const practiceExam = require("./practice-exam");
const courseConversations = require("../shared/study").courseConversations;
const studyThinking = require("../shared/study").studyThinking;
const learningStyle = require("../shared/study").learningStyle;
const chatFileLibrary = require("./chat-file-library");
const problemSet = require("./problem-set");

function createStudyChatWrites({
  db, studyJobs, studyIndex, usage, readJson, sendJson, sendError, summarizeStudyChat,
  canUseAdvancedStudyThinking, streamCourseChat, normalizeChatAttachments, studySources,
  storageQuota, saveChatQuestion, studyAnswerContext, callAi, saveReply
}) {
  const activePracticeRequests = new Set();

  async function createConversation(req, res, user, courseId, course) {
    const body = await readJson(req, 4096);
    let title;
    try { title = courseConversations.title(body.title ?? "新对话"); } catch (error) { return sendError(res, 400, error.message); }
    return sendJson(res, 201, { conversation: await db.createConversation(user.id, courseId, title, { courseGuard: course }) });
  }

  async function deleteConversation(res, user, courseId, childId) {
    await studyJobs.cancelConversation(user.id, courseId, childId);
    const deleted = await db.deleteConversation(user.id, courseId, childId);
    studyIndex.invalidate(user.id, courseId);
    if (deleted) await db.deleteMaterials(user.id, courseId, "STUDYINDEX#");
    return deleted ? sendJson(res, 200, { ok: true }) : sendError(res, 404, "Conversation not found.");
  }

  async function renameConversation(req, res, user, courseId, course, childId) {
    const body = await readJson(req, 4096);
    let title;
    try { title = courseConversations.title(body.title); } catch (error) { return sendError(res, 400, error.message); }
    const conversation = await db.renameConversation(user.id, courseId, childId, title, { courseGuard: course });
    return conversation ? sendJson(res, 200, { conversation }) : sendError(res, 404, "Conversation not found.");
  }

  async function summarize(req, res, user, courseId, course) {
    res.setHeader("Cache-Control", "private, no-store");
    const body = await readJson(req, 4096);
    if (body?.ownerId !== user.id) return sendError(res, 403, "登录账号已变更，请重新打开学习区。");
    const { conversationId } = body;
    if (typeof conversationId !== "string" || !conversationId || conversationId.length > 100 ||
        course.chatType === "general" && conversationId !== courseConversations.DEFAULT_ID)
      return sendError(res, 400, "对话无效。");
    const conversation = await db.getConversation(user.id, courseId, conversationId);
    if (!conversation) return sendError(res, 404, "对话不存在。");
    const project = await summarizeStudyChat({ userId: user.id, course, conversation, language: body.language === "en" ? "en" : "zh-CN" });
    return sendJson(res, 200, { project });
  }

  async function taskAction(req, res, job) {
    const body = await readJson(req, 4096);
    if (!["cancel", "retry"].includes(body.action)) return sendError(res, 400, "任务操作无效。");
    // Older clients send only the action. New clients also protect against
    // a request that reaches us after another tab has retried the same job.
    if (body.retryGeneration !== undefined) {
      if (!Number.isSafeInteger(body.retryGeneration) || body.retryGeneration < 0) return sendError(res, 400, "任务操作无效。");
      if (body.retryGeneration !== (job.retryGeneration ?? 0)) return sendError(res, 409, "学习记录已更新，请刷新后重试。");
    }
    trace.link(job.id, body.action);
    const updated = await studyJobs[body.action](job);
    return sendJson(res, 200, { job: await studyJobs.publicJob(updated) });
  }

  async function send(req, res, user, courseId, course) {
    const body = await readJson(req);
    const email = course.chatType === "general" && body.mode === "email";
    if (email) usage.feature("mailbox");
    const requestedEffort = body.thinkingEffort ?? "auto";
    const thinkingEffort = email || requestedEffort === "auto" ? undefined : requestedEffort;
    if (thinkingEffort !== undefined) {
      if (typeof thinkingEffort !== "string" || !Object.hasOwn(studyThinking.levels, thinkingEffort)) return sendError(res, 400, "无效的思考强度。");
      if (studyThinking.levels[thinkingEffort].plusOnly && !canUseAdvancedStudyThinking(user)) return sendError(res, 403, "深度和极限思考仅限 Plus、Pro、Co-admin 和开发者使用。");
    }
    const conversationId = body.conversationId ?? courseConversations.DEFAULT_ID;
    if (typeof conversationId !== "string" || conversationId.length > 100 || course.chatType === "general" && conversationId !== courseConversations.DEFAULT_ID) return sendError(res, 400, "Invalid conversation.");
    if (!(await db.getConversation(user.id, courseId, conversationId))) return sendError(res, 404, "Conversation not found.");
    if (body.practice !== undefined) {
      const request = practiceExam.parseRequest(body.practice, user.id);
      const key = JSON.stringify([user.id, courseId, conversationId, request.paperId]);
      if (activePracticeRequests.has(key)) return sendError(res, 409, "这份试卷已在批改，请稍后查看。");
      activePracticeRequests.add(key);
      try {
        const messages = await db.listMessages(user.id, courseId, Infinity, conversationId);
        const practice = practiceExam.prepare(messages, request);
        if (practice.reuse) return sendJson(res, 200, { messages: practice.reuse });
        if (!process.env.OPENAI_API_KEY) return sendError(res, 503, "AI 批改暂不可用，请稍后重试。");
        usage.mode("exam");
        return await streamCourseChat(req, res, {
          user, course, conversationId, mode: "exam", attachments: [], message: practice.message, thinkingEffort, practice
        });
      } finally {
        activePracticeRequests.delete(key);
      }
    }
    const rawMessage = String(body.message || "").trim().slice(0, 4000);
    const mode = course.chatType === "general" ? "general" : String(body.mode || "guided").slice(0, 40);
    if (!email) usage.mode(mode);
    const attachments = await normalizeChatAttachments(body.attachments);
    const message = rawMessage || (attachments.length || body.fileNumbers?.length ? "Please analyze the attached file(s)." : "");
    if (!message) return sendError(res, 400, "Message is required.");
    const effectiveUser = body.learningStyle && typeof body.learningStyle === "object" && !Array.isArray(body.learningStyle)
      ? { ...user, preferences: learningStyle.normalize(body.learningStyle) } : user;
    // A quoted paragraph is evidence, not an instruction to select files or start a task.
    // Keep the complete original message for chat history and the model.
    const boundary = body.docsQuestionLength;
    const question = Number.isSafeInteger(boundary) && boundary > 0 && boundary < message.length
      && /^\n\n(?:论文选文|Paper excerpt)\n[\s\S]+/.test(message.slice(boundary))
      ? message.slice(0, boundary) : message;
    const referencedFiles = await chatFileLibrary.resolve(db, user.id, courseId, conversationId, question, course, body.fileNumbers);
    const context = { user: effectiveUser, course, conversationId, message, question, mode, attachments, email, referencedFiles, thinkingEffort };
    if (body.fileNumbers?.length) {
      const selected = new Set(body.fileNumbers);
      context.fileReferences = referencedFiles.filter(file => selected.has(file.number))
        .map(file => ({ number: file.number, name: file.originalName }));
      context.displayText = rawMessage;
    }
    if (body.background === true && course.chatType !== "general" && process.env.OPENAI_API_KEY) {
      let sources = [...attachments.map((item, index) => ({ ...item, id: `upload:${index}` })), ...referencedFiles];
      if (!sources.length && problemSet.wantsWholeSet(question, mode)) {
        const available = await studySources({ userId: user.id, courseId, conversationId });
        const retained = available.filter((source) => source.id.startsWith("attachment:"));
        const latestGroup = retained.at(-1)?.materialId;
        sources = problemSet.selectProblemSources(available, question, retained.filter((source) => source.materialId === latestGroup));
      }
      const detected = studyJobs.detectSet({ message: question, mode, sources });
      if (detected) {
        const create = () => studyJobs.create(context, detected, body.requestId);
        const job = attachments.length ? await storageQuota.serialize(user.id, create) : await create();
        trace.link(job.id, "submit");
        usage.reached("question");
        const question = await db.getStudyQuestion(user.id, courseId, conversationId, job);
        return sendJson(res, 202, { job: await studyJobs.publicJob(job), message: question });
      }
    }
    // A reselected attachment can change classification. Never turn a retry of
    // an existing set into an ordinary paid chat. Fresh messages need no scan.
    if (body.retryAttachments === true && course.chatType !== "general") {
      await studyJobs.checkReselection(context, body.requestId);
    }
    if (body.stream === true) return streamCourseChat(req, res, context, attachments.length ? await saveChatQuestion(context) : undefined);
    const userMessage = await saveChatQuestion(context);
    if (course.chatType !== "general") usage.reached("question");
    const { prompt, model: selectedModel, notice } = await studyAnswerContext(context);
    trace.stage("answer");
    const aiContent = placeNotice(await callAi(prompt, selectedModel, null, thinkingEffort), notice);
    trace.stage("save");
    const assistantMessage = await saveReply(context, aiContent);
    if (course.chatType !== "general" && process.env.OPENAI_API_KEY) usage.reached("firstStudy");
    else if (!process.env.OPENAI_API_KEY) usage.outcome(204);
    return sendJson(res, 201, { messages: [userMessage, assistantMessage], model: selectedModel });
  }

  return { createConversation, deleteConversation, renameConversation, summarize, taskAction, send };
}

module.exports = { createStudyChatWrites };
