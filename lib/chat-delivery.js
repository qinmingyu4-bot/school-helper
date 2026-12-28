"use strict";
const trace = require("./request-trace");
const { createId } = require("./security");
const { bytes: storedBytes } = require("./storage-quota");
const { placeNotice } = require("./study-scope");
const practiceExam = require("./practice-exam");

function createChatDelivery({
  db, storageQuota, alipay, usage, getChatCourse, chatAttachmentLabel, chatAttachmentMetadata,
  complexAiModel, studyAnswerContext, callAi, callAiWithChatCompletions
}) {
  async function saveChatQuestion({ user, course, conversationId, message, mode, attachments, fileReferences, displayText = message, messageId = createId("msg"), studyJobId, createdAt, practice, jobGuard }) {
    const reference = studyJobId ? ["CHAT", createdAt, messageId].join("#") : undefined;
    const owner = studyJobId && attachments.length
      ? { ...await db.getUser(user.id, { consistent: true }), id: user.id, paidMembershipExpiresAt: await alipay.entitlement(user.id) } : user;
    return storageQuota.withUpload(owner, attachments.length ? storedBytes(attachments) : 0, async () => {
      const attachmentRef = attachments.length ? reference || `CHAT#${new Date().toISOString()}#${messageId}` : null;
      const record = {
        id: messageId, userId: user.id, courseId: course.id, conversationId, role: "user",
        content: message + chatAttachmentLabel(attachments), displayText, mode,
        ...(fileReferences?.length ? { fileReferences } : {}),
        ...(attachmentRef ? { attachments: chatAttachmentMetadata(course.id, attachmentRef, attachments), attachmentRef } : {}),
        ...(studyJobId ? { studyJobId, createdAt } : {}), ...(practice?.attempt ? { practiceAttempt: practice.attempt } : {})
      };
      // Storage publishes the message and its attachment references together.
      return studyJobId ? db.saveStudyMessage(record, { attachments, jobGuard }) : db.createMessage(record, { courseGuard: course, attachments });
    }, reference ? { courseId: course.id, id: reference } : undefined);
  }

  async function saveReply({ user, course, conversationId, mode }, content, metadata) {
    const id = createId("msg");
    try {
      return await db.createMessage({ id, userId: user.id, courseId: course.id, conversationId, role: "assistant", content, mode, ...metadata }, { courseGuard: course });
    } catch (error) {
      // The write may have succeeded before its acknowledgement was lost.
      // Reconcile the original ID only. Never create a second interrupted answer.
      const history = await db.listMessages(user.id, course.id, 80, conversationId).catch(() => []);
      const saved = history.find(item => item.id === id && item.role === "assistant");
      if (saved) return saved;
      throw error;
    }
  }

  async function streamCourseChat(req, res, context, acceptedMessage) {
    const { user, course, conversationId, message, mode, attachments } = context;
    const controller = new AbortController();
    let partial = "";
    let userMessage;
    let assistantMessage, saving = false;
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
    send("status", { phase: "preparing", traceId: trace.id() });
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(": heartbeat\n\n");
    }, 10000);
    const timeout = setTimeout(() => controller.abort(new Error("AI reply timed out.")), 180000);
    try {
      userMessage = acceptedMessage || await saveChatQuestion(context);
      if (course.chatType !== "general") usage.reached("question");
      send("start", { message: userMessage });
      controller.signal.throwIfAborted();
      const { prompt, model, notice } = context.practice
        ? { prompt: context.practice.prompt, model: complexAiModel }
        : await studyAnswerContext({ ...context, signal: controller.signal });
      controller.signal.throwIfAborted();
      trace.stage("answer");
      send("status", { phase: "thinking" });
      let pending = "";
      const stream = {
        signal: controller.signal,
        onStatus: (phase) => send("status", { phase }),
        onDelta: async (text) => {
          controller.signal.throwIfAborted();
          if (!partial && notice) {
            pending += text;
            if (pending.length > 1024 * 1024) throw new Error("AI stream exceeded the reply buffer limit.");
            text = placeNotice(pending, notice, true);
            if (!text) return;
            pending = "";
          }
          if (partial.length + text.length > 1024 * 1024 || res.writableLength > 1024 * 1024) throw new Error("AI stream exceeded the reply buffer limit.");
          if (text) trace.firstDelta();
          partial += text;
          send("delta", { text });
        }
      };
      const reply = context.practice
        ? await callAiWithChatCompletions(prompt, model, stream, { thinkingEffort: context.thinkingEffort })
        : await callAi(prompt, model, stream, context.thinkingEffort);
      controller.signal.throwIfAborted();
      const content = placeNotice(reply, notice);
      // Unconfigured AI uses the existing local fallback, still as stream events.
      if (!partial) send("delta", { text: content });
      trace.stage("save");
      send("status", { phase: "saving" });
      if (!(await getChatCourse(user.id, course.id))) throw new Error("Course was deleted during the reply.");
      controller.signal.throwIfAborted();
      saving = true;
      assistantMessage = await saveReply(context, content, practiceExam.resultMetadata(context.practice, userMessage.id));
      usage.outcome(!process.env.OPENAI_API_KEY ? 204 : 200);
      if (course.chatType !== "general" && process.env.OPENAI_API_KEY) usage.reached("firstStudy");
      send("done", { messages: [userMessage, assistantMessage], model });
    } catch (error) {
      const status = controller.signal.aborted ? (controller.signal.reason?.name === "AbortError" ? 499 : 504) : error.statusCode || 502;
      const detail = trace.failure(controller.signal.aborted ? controller.signal.reason : error, status);
      usage.outcome(status);
      usage.failureKind(error);
      if (userMessage && !saving && partial && await getChatCourse(user.id, course.id)) {
        try {
          assistantMessage = await saveReply(context, partial, { interrupted: true });
        } catch {
          console.error("StudyBridge interrupted reply could not be saved.");
        }
      }
      send("error", { ...detail, error: trace.failureMessage(detail.reason, error.usageError ? error.message : "回复已中断，请重新提问。"), messages: [userMessage, assistantMessage].filter(Boolean) });
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      res.off("close", close);
      res.off("error", close);
      res.end();
    }
  }

  return { saveChatQuestion, streamCourseChat, saveReply };
}

module.exports = { createChatDelivery };
