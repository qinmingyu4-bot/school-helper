"use strict";

const practiceExam = require("../practice-exam");
const learningStyle = require("../../public/learning-style");
const chatFileLibrary = require("../chat-file-library");
const studyThinking = require("../../public/study-thinking");
const courseConversations = require("../../public/course-conversations");
const { createId } = require("../security");
const NEXT = require("./next");

module.exports = function createStudyRoutes({
  callAi, canUseAdvancedStudyThinking, chatMessagesForDisplay, db,
  normalizeChatAttachments, readJson, saveChatQuestion, sendError, sendJson, storageQuota,
  streamCourseChat, studyAnswerContext, studyIndex, studyJobs, studySources, studyVisual,
  summarizeStudyChat, usage
}) {
  const activePracticeRequests = new Set();
  return async function routeStudy(req, res, url, method, { course, courseId, child, childId, user }) {
    if (child === "conversations") {
      if (course.chatType === "general") return sendError(res, 400, "主聊天不属于课程对话目录。");
      if (method === "GET" && !childId) return sendJson(res, 200, { conversations: await db.listConversations(user.id, courseId) });
      if (method === "POST" && !childId) {
        const body = await readJson(req, 4096);
        let title;
        try { title = courseConversations.title(body.title ?? "新对话"); } catch (error) { return sendError(res, 400, error.message); }
        return sendJson(res, 201, { conversation: await db.createConversation(user.id, courseId, title) });
      }
      if (method === "DELETE" && childId) {
        await studyJobs.cancelConversation(user.id, courseId, childId);
        const deleted = await db.deleteConversation(user.id, courseId, childId);
        studyIndex.invalidate(user.id, courseId);
        if (deleted) await db.deleteMaterials(user.id, courseId, "STUDYINDEX#");
        return deleted ? sendJson(res, 200, { ok: true }) : sendError(res, 404, "Conversation not found.");
      }
      if (method === "PATCH" && childId) {
        const body = await readJson(req, 4096);
        let title;
        try { title = courseConversations.title(body.title); } catch (error) { return sendError(res, 400, error.message); }
        const conversation = await db.renameConversation(user.id, courseId, childId, title);
        return conversation ? sendJson(res, 200, { conversation }) : sendError(res, 404, "Conversation not found.");
      }
    }
    if (child === "chat-summary" && !childId && method === "POST") {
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
    if (child === "file-library" && method === "GET") {
      const conversationId = url.searchParams.get("conversationId") || courseConversations.DEFAULT_ID;
      if (!(await db.getConversation(user.id, courseId, conversationId))) return sendError(res, 404, "Conversation not found.");
      res.setHeader("Cache-Control", "private, no-store");
      const files = await chatFileLibrary.list(db, user.id, course, conversationId);
      return sendJson(res, 200, { files: files.map(({ number, name, kind, excerpt }) => ({ number, name, kind, excerpt })) });
    }
    if (child === "messages" && method === "GET") {
      const conversationId = url.searchParams.get("conversationId") || courseConversations.DEFAULT_ID;
      if (!(await db.getConversation(user.id, courseId, conversationId))) return sendError(res, 404, "Conversation not found.");
      return sendJson(res, 200, { messages: await chatMessagesForDisplay(user.id, courseId, conversationId) });
    }
    if (child === "study-source" && childId && method === "GET") {
      res.setHeader("Cache-Control", "private, no-store");
      const selected = require("../study-source-preview").selection(url.searchParams);
      const job = await studyJobs.get(user.id, courseId, childId);
      if (!job || job.conversationId !== selected.conversation || !await db.getConversation(user.id, courseId, job.conversationId))
        return sendError(res, 404, "找不到这条出处。");
      const { source, view } = await studyJobs.citation(job, selected);
      if (url.searchParams.get("pdf") !== "1") return sendJson(res, 200, view);
      if (!view.pdf) return sendError(res, 404, "原始 PDF 暂不可用。");
      const original = await studyVisual(job, source).catch((error) => {
        if (/material is missing/i.test(error.message)) return null;
        throw error;
      });
      if (!original?.dataUrl?.startsWith("data:application/pdf;base64,")) return sendError(res, 404, "原始 PDF 暂不可用。");
      const bytes = Buffer.from(original.dataUrl.slice("data:application/pdf;base64,".length), "base64");
      res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": bytes.length, "Content-Disposition": "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox" });
      return res.end(bytes);
    }
    if (child === "study-jobs") {
      if (childId) {
        const job = await studyJobs.get(user.id, courseId, childId);
        if (!job || !await db.getConversation(user.id, courseId, job.conversationId)) return sendError(res, 404, "任务不存在。");
        if (method === "GET") return sendJson(res, 200, { job: await studyJobs.publicJob(job) });
        if (method === "POST") {
          const body = await readJson(req, 4096);
          if (!["cancel", "retry"].includes(body.action)) return sendError(res, 400, "任务操作无效。");
          const updated = await studyJobs[body.action](job);
          return sendJson(res, 200, { job: await studyJobs.publicJob(updated) });
        }
      } else if (method === "GET") {
        const conversationId = url.searchParams.get("conversationId") || "default";
        if (!await db.getConversation(user.id, courseId, conversationId)) return sendError(res, 404, "Conversation not found.");
        const jobs = await db.listStudyJobs(user.id, courseId, conversationId);
        const selected = jobs.filter((job, index) => index < 12 || ["accepting", "queued", "planning", "running"].includes(job.status));
        return sendJson(res, 200, { jobs: await Promise.all(selected.map((job) => studyJobs.publicJob(job))) });
      }
    }
    if (child === "attachments" && childId && method === "GET") {
      let reference;
      try { reference = decodeURIComponent(childId); } catch { return sendError(res, 400, "Invalid attachment reference."); }
      const index = url.searchParams.get("index");
      if (!reference.startsWith("CHAT#") || reference.length > 200 || !/^\d{1,2}$/.test(index || "")) return sendError(res, 404, "Attachment not found.");
      let attachments;
      try { attachments = await db.readMaterial(user.id, courseId, reference); } catch { return sendError(res, 404, "Attachment not found."); }
      const attachment = Array.isArray(attachments) ? attachments[Number(index)] : null;
      const match = attachment?.kind === "image" && String(attachment.dataUrl || "").match(/^data:(image\/(?:png|jpeg|webp|gif|avif|bmp));base64,([A-Za-z0-9+/=\r\n]+)$/i);
      if (!match) return sendError(res, 404, "Image preview is unavailable.");
      const bytes = Buffer.from(match[2], "base64");
      res.writeHead(200, {
        "content-type": match[1].toLowerCase(), "content-length": bytes.length,
        "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(attachment.name)}`
      });
      return res.end(bytes);
    }
    if (child === "chat" && method === "POST") {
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
      const referencedFiles = await chatFileLibrary.resolve(db, user.id, course, conversationId, rawMessage, body.fileNumbers);
      const selectedNumbers = new Set(body.fileNumbers);
      const fileReferences = referencedFiles.filter(file => selectedNumbers.has(file.number)).map(file => ({ number: file.number, name: file.originalName }));
      const message = rawMessage || (attachments.length || fileReferences.length ? "Please analyze the attached file(s)." : "");
      if (!message) return sendError(res, 400, "Message is required.");
      const effectiveUser = body.learningStyle && typeof body.learningStyle === "object" && !Array.isArray(body.learningStyle)
        ? { ...user, preferences: learningStyle.normalize(body.learningStyle) } : user;
      const context = { user: effectiveUser, course, conversationId, message, mode, attachments, email, referencedFiles, thinkingEffort,
        ...(fileReferences.length ? { fileReferences, displayText: rawMessage } : {}) };
      if (body.background === true && course.chatType !== "general" && process.env.OPENAI_API_KEY) {
        let sources = [...attachments.map((item, index) => ({ ...item, id: `upload:${index}` })), ...referencedFiles];
        if (!sources.length && require("../problem-set").wantsWholeSet(message, mode)) {
          const available = await studySources({ userId: user.id, courseId, conversationId });
          const retained = available.filter((source) => source.id.startsWith("attachment:"));
          const latestGroup = retained.at(-1)?.materialId;
          sources = require("../problem-set").selectProblemSources(available, message, retained.filter((source) => source.materialId === latestGroup));
        }
        const detected = studyJobs.detectSet({ message, mode, sources });
        if (detected) {
          const create = () => studyJobs.create(context, detected, body.requestId);
          const job = attachments.length ? await storageQuota.serialize(user.id, create) : await create();
          usage.reached("question");
          const question = (await db.listMessages(user.id, courseId, Infinity, conversationId)).find((item) => item.id === job.messageId);
          return sendJson(res, 202, { job: await studyJobs.publicJob(job), message: question });
        }
      }
      if (body.stream === true) return streamCourseChat(req, res, context, attachments.length ? await saveChatQuestion(context) : undefined);
      const userMessage = await saveChatQuestion(context);
      if (course.chatType !== "general") usage.reached("question");
      const { prompt, model: selectedModel } = await studyAnswerContext(context);
      const aiContent = await callAi(prompt, selectedModel, null, thinkingEffort);
      const assistantMessage = await db.createMessage({ id: createId("msg"), userId: user.id, courseId, conversationId, role: "assistant", content: aiContent, mode });
      if (course.chatType !== "general" && process.env.OPENAI_API_KEY) usage.reached("firstStudy");
      else if (!process.env.OPENAI_API_KEY) usage.outcome(204);
      return sendJson(res, 201, { messages: [userMessage, assistantMessage], model: selectedModel });
    }

    return NEXT;
  };
};
