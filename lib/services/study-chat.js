"use strict";

const practiceExam = require("../practice-exam");
const chatSpaces = require("../../public/chat-spaces");
const courseConversations = require("../../public/course-conversations");
const { createId } = require("../security");
const { bytes: storedBytes } = require("../storage-quota");
const { buildMaterialContext, selectStudyVisuals } = require("../study-context");
const { expandStudySearch } = require("../study-search");
const { studyAnswerDetail } = require("../study-answer-detail");

module.exports = function createStudyChat({
  alipay, buildStudyPrompt, callAi, callAiWithChatCompletions, chatAttachmentLabel, chatAttachmentMetadata,
  chooseAiModel, complexAiModel, db, getWeatherContextForQuestion, listUserScheduleItems, simpleAiModel,
  storageQuota, studyIndex, usage
}) {
  async function getChatCourse(userId, courseId) {
    // A virtual, account-scoped space reuses durable chat storage without creating a course.
    return courseId === chatSpaces.general.id ? { ...chatSpaces.general, userId } : db.getCourse(userId, courseId);
  }

  async function studyAnswerContext({ user, course, conversationId = courseConversations.DEFAULT_ID, message, mode, attachments, referencedFiles = [], signal, email = false, thinkingEffort }) {
    const [documents, history, scheduleItems, weatherContext, savedAttachments] = await Promise.all([
      referencedFiles.length || course.chatType === "general" ? [] : db.listDocuments(user.id, course.id).then(items => items.filter(doc => !doc.blankNote)),
      db.listMessages(user.id, course.id, 80, conversationId),
      course.chatType === "general" && !/deadline|\bdue\b|\bddl\b|考试|作业|截止|提醒|日程/i.test(message) ? [] : listUserScheduleItems(user.id),
      getWeatherContextForQuestion(message, user),
      referencedFiles.length ? [...referencedFiles, ...attachments] : db.listChatAttachments(user.id, course.id, conversationId)
    ]);
    if (referencedFiles.length) attachments = savedAttachments;
    // Select by file priority before loading more private originals into memory.
    const named = doc => message.toLowerCase().includes(doc.title.toLowerCase());
    const visualDocs = documents.filter(doc => doc.hasSourcePdf || doc.figureCount)
      .sort((a, b) => Number(named(b)) - Number(named(a)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    let selected = selectStudyVisuals(savedAttachments, message, attachments);
    for (const doc of visualDocs) {
      if (selected.length >= 8 && !named(doc)) break;
      try {
        const file = await db.readMaterial(user.id, course.id, `DOCFILE#${doc.id}#${doc.hasSourcePdf ? "PDF" : "FIGURES"}`);
        if (file) selected = selectStudyVisuals([{ ...file, documentId: doc.id, sourceName: doc.title }, ...selected], message, attachments);
      } catch { /* Keep readable course text if a private original is missing. */ }
    }
    const documentVisuals = selected.filter(file => file.documentId);
    const model = chooseAiModel({ email, history, mode, message, attachments, documents, savedAttachments: course.chatType === "general" ? [] : [...documentVisuals, ...savedAttachments] });
    const searchQueries = await expandStudySearch({ documents, attachments: savedAttachments, history, message, signal,
      generate: process.env.OPENAI_API_KEY ? (messages, options) => callAiWithChatCompletions(messages, simpleAiModel, null, { ...options, store: false }) : null });
    let materialContext;
    if (require("../study-context").materialContextNeedsRetrieval({ documents, attachments: savedAttachments })) {
      try {
        const sources = [...documents.map((doc) => ({ id: `doc:${doc.id}`, name: doc.title, text: doc.text, sourcePages: doc.sourcePages })),
          ...savedAttachments.filter((item) => item.kind !== "image").map((item, index) => ({ ...item, id: `retained:${index}:${item.name}` }))];
        const query = [message, ...attachments.map((item) => String(item.text || "").slice(0, 4000))].join("\n");
        const evidence = await studyIndex.retrieve(user.id, course.id, sources, query, searchQueries, { limit: 22 });
        if (evidence.length) {
          const fresh = buildMaterialContext({ attachments, currentAttachments: attachments, message, budget: 14000 });
          materialContext = "Indexed passages from this course/conversation only. Selected passages, not exhaustive coverage.\n" + fresh + "\n\n" + evidence.map((item) => item.context).join("\n\n");
        }
      } catch { /* The existing bounded retrieval remains available if an index cannot be read. */ }
    }
    console.log(`StudyBridge AI route: ${model} | mode=${mode} | docs=${documents.length} | schedule=${scheduleItems.length} | attachments=${attachments.length}`);
    return { model, prompt: buildStudyPrompt({ user, course, documents, history, scheduleItems, weatherContext, mode, message, answerDetail: email ? "" : studyAnswerDetail(thinkingEffort), attachments: savedAttachments, currentAttachments: attachments, documentVisuals, searchQueries, materialContext }) };
  }

  async function saveChatQuestion({ user, course, conversationId, message, mode, attachments, fileReferences, displayText = message, messageId = createId("msg"), studyJobId, createdAt, practice }) {
    const reference = studyJobId ? ["CHAT", createdAt, messageId].join("#") : undefined;
    const owner = studyJobId && attachments.length
      ? { ...await db.getUser(user.id, { consistent: true }), id: user.id, paidMembershipExpiresAt: await alipay.entitlement(user.id) } : user;
    return storageQuota.withUpload(owner, attachments.length ? storedBytes(attachments) : 0, async () => {
      const attachmentRef = await db.saveChatAttachments(user.id, course.id, messageId, attachments, reference);
      try {
        const record = { id: messageId, userId: user.id, courseId: course.id, conversationId, role: "user", content: `${message}${chatAttachmentLabel(attachments)}`, displayText, ...(fileReferences?.length ? { fileReferences } : {}), ...(attachmentRef ? { attachments: chatAttachmentMetadata(course.id, attachmentRef, attachments), attachmentRef } : {}), mode,
          ...(studyJobId ? { studyJobId, createdAt } : {}), ...(practice?.attempt ? { practiceAttempt: practice.attempt } : {}) };
        return await (studyJobId ? db.saveStudyMessage(record) : db.createMessage(record));
      } catch (error) {
        if (attachmentRef) await db.deleteMaterials(user.id, course.id, `${attachmentRef}#`);
        if (attachmentRef) await db.deleteMaterials(user.id, course.id, `STUDYSOURCE#${attachmentRef}#`);
        throw error;
      }
    }, reference ? { courseId: course.id, id: reference } : undefined);
  }

  async function streamCourseChat(req, res, context, acceptedMessage) {
    const { user, course, conversationId, message, mode, attachments } = context;
    const controller = new AbortController();
    let partial = "";
    let userMessage;
    let assistantMessage;
    const send = (event, data) => {
      if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const close = () => controller.abort();
    res.on("close", close);
    res.on("error", close);
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no"
    });
    send("status", { phase: "preparing" });
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(": heartbeat\n\n");
    }, 10000);
    const timeout = setTimeout(() => controller.abort(new Error("AI reply timed out.")), 180000);
    try {
      userMessage = acceptedMessage || await saveChatQuestion(context);
      if (course.chatType !== "general") usage.reached("question");
      send("start", { message: userMessage });
      controller.signal.throwIfAborted();
      const { prompt, model } = context.practice
        ? { prompt: context.practice.prompt, model: complexAiModel }
        : await studyAnswerContext({ ...context, signal: controller.signal });
      controller.signal.throwIfAborted();
      send("status", { phase: "thinking" });
      const stream = {
        signal: controller.signal,
        onStatus: (phase) => send("status", { phase }),
        onDelta: async (text) => {
          controller.signal.throwIfAborted();
          if (partial.length + text.length > 1024 * 1024 || res.writableLength > 1024 * 1024) throw new Error("AI stream exceeded the reply buffer limit.");
          partial += text;
          send("delta", { text });
        }
      };
      const content = context.practice
        ? await callAiWithChatCompletions(prompt, model, stream, { thinkingEffort: context.thinkingEffort })
        : await callAi(prompt, model, stream, context.thinkingEffort);
      controller.signal.throwIfAborted();
      // Unconfigured AI uses the existing local fallback, still as stream events.
      if (!partial) send("delta", { text: content });
      send("status", { phase: "saving" });
      if (!(await getChatCourse(user.id, course.id))) throw new Error("Course was deleted during the reply.");
      assistantMessage = await db.createMessage({ id: createId("msg"), userId: user.id, courseId: course.id, conversationId, role: "assistant", content, mode,
        ...practiceExam.resultMetadata(context.practice, userMessage.id) });
      usage.outcome(!process.env.OPENAI_API_KEY ? 204 : 200);
      if (course.chatType !== "general" && process.env.OPENAI_API_KEY) usage.reached("firstStudy");
      send("done", { messages: [userMessage, assistantMessage], model });
    } catch (error) {
      const status = controller.signal.aborted ? (controller.signal.reason?.name === "AbortError" ? 499 : 504) : error.statusCode || 502;
      usage.outcome(status);
      usage.failureKind(error);
      if (!controller.signal.aborted) console.error("StudyBridge streaming reply failed:", error);
      if (userMessage && !assistantMessage && await getChatCourse(user.id, course.id)) {
        try {
          assistantMessage = await db.createMessage({ id: createId("msg"), userId: user.id, courseId: course.id, conversationId, role: "assistant", content: partial, mode, interrupted: true });
        } catch (saveError) {
          console.error("StudyBridge interrupted reply could not be saved:", saveError);
        }
      }
      send("error", { diagnosticStatus: status, error: error.usageError ? error.message : "回复已中断，请重新提问。", messages: [userMessage, assistantMessage].filter(Boolean) });
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      res.off("close", close);
      res.off("error", close);
      res.end();
    }
  }

  return { getChatCourse, streamCourseChat, saveChatQuestion, studyAnswerContext };
};
