"use strict";
const { isStudyCourse } = require("./course-directory");
const path = require("node:path");
const courseNotes = require("./course-notes");
const { readCourseOriginal } = require("./course-original");
const { isActiveStudyJob } = require("./study-job-status");
const courseConversations = require("../shared/study").courseConversations;
const chatFileLibrary = require("./chat-file-library");
const { messagePage } = require("./message-history");
const { selection } = require("./study-source-preview");
const trace = require("./request-trace");

function createCourseApi({
  db, requireUser, getChatCourse, courseWrites, courseHistory, chatWrites, noteWrites,
  notes, learningLoop, studyJobs, studyVisual, chatMessagesForDisplay, displayAttachments,
  readJson, sendJson, sendError, decodeBase64Data
}) {
  async function original(res, userId, courseId, id) {
    const document = await db.getDocumentHeader(userId, courseId, id);
    if (!document?.originalFileName) return sendError(res, 404, "Original file unavailable.");
    const file = await readCourseOriginal(db, userId, courseId, id, document.originalIsPdf, decodeBase64Data);
    if (!file) return sendError(res, 404, "Original file unavailable.");
    const name = document.originalFileName;
    const ext = path.extname(name).slice(1).toLowerCase();
    res.writeHead(200, {
      "Content-Type": file.mime, "Content-Length": file.bytes.length, "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="original.${ext}"; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, "%27")}`
    });
    return res.end(file.bytes);
  }

  async function note(req, res, url, method, user, courseId, child, childId) {
    res.setHeader("Cache-Control", "private, no-store");
    const document = await db.getDocumentHeader(user.id, courseId, childId);
    if (!courseNotes.isNoteSource(document)) return sendError(res, 404, "Note source not found.");
    if (child === "note-source" && method === "GET") {
      let bytes;
      if (document.blankNote) {
        bytes = await courseNotes.blankPdf(document.blankOrientation, document.sourcePageCount || 1, document.paperTemplate);
      } else {
        const source = await readCourseOriginal(db, user.id, courseId, childId, true, decodeBase64Data);
        if (!source) return sendError(res, 404, "PDF not found.");
        bytes = source.bytes;
      }
      res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": bytes.length, "Content-Disposition": "inline" });
      return res.end(bytes);
    }
    if (child === "notes" && method === "POST") return noteWrites.append(req, res, user, courseId, childId);

    if (child === "notes" && method === "GET" && url.searchParams.get("all") === "true") return sendJson(res, 200, await notes.readAll(user.id, courseId, childId));
    const page = Number(url.searchParams.get("page"));
    if (!Number.isInteger(page) || page < 1 || page > (document.sourcePageCount || 10000)) return sendError(res, 400, "Invalid page.");
    if (child === "notes" && method === "GET") return sendJson(res, 200, await notes.read(user.id, courseId, childId, page));
    if (child === "notes" && method === "PUT") return noteWrites.save(req, res, user, courseId, childId, page);
    return sendError(res, 405, "Method not allowed.");
  }

  async function learning(req, res, url, method, user, courseId, course, childId) {
    if (!isStudyCourse(course)) return sendError(res, 400, "请先选择一门课程。");
    res.setHeader("Cache-Control", "private, no-store");
    if (method === "GET" && !childId) return sendJson(res, 200, { learning: await learningLoop.read(user.id, courseId) });
    if (method === "GET" && childId === "quiz") return sendJson(res, 200, { quiz: await learningLoop.getQuiz(user.id, courseId, url.searchParams.get("id")) });
    if (method === "GET" && childId === "source") return sendJson(res, 200, { sources: await learningLoop.source(user.id, courseId, url.searchParams.get("topicId")) });
    if (method === "POST") {
      const body = await readJson(req, 16000);
      if (!body || typeof body !== "object" || Array.isArray(body)) return sendError(res, 400, "学习操作格式无效。");
      if (childId === "recommendations") return sendJson(res, 200, await learningLoop.recommendations(user.id, courseId, body));
      if (childId === "extract") await learningLoop.extract(user, courseId, body);
      else if (childId === "topics") await learningLoop.topics(user.id, courseId, body);
      else if (childId === "quiz") return sendJson(res, 200, { quiz: await learningLoop.quiz(user, courseId, body) });
      else if (childId === "submit") return sendJson(res, 200, { quiz: await learningLoop.submit(user.id, courseId, body) });
      else if (childId === "help") return sendJson(res, 200, { quiz: await learningLoop.help(user.id, courseId, body) });
      else if (childId === "plan") await learningLoop.plan(user.id, course, body);
      else if (childId === "preferences") await learningLoop.preferences(user.id, courseId, body);
      else return sendError(res, 404, "学习操作不存在。");
      return sendJson(res, 200, { learning: await learningLoop.read(user.id, courseId) });
    }
    return sendError(res, 405, "Method not allowed.");
  }

  async function conversation(res, url, user, courseId, course, child) {
    const conversationId = url.searchParams.get("conversationId") || courseConversations.DEFAULT_ID;
    if (!await db.getConversation(user.id, courseId, conversationId)) return sendError(res, 404, "Conversation not found.");
    if (child === "study-jobs") {
      const jobs = await db.listStudyJobs(user.id, courseId, conversationId);
      const selected = jobs.filter((job, index) => index < 12 || isActiveStudyJob(job));
      return sendJson(res, 200, { jobs: await Promise.all(selected.map(job => studyJobs.publicJob(job))) });
    }
    if (child === "file-library") {
      const files = await chatFileLibrary.list(db, user.id, courseId, conversationId, course);
      return sendJson(res, 200, { files: files.map(({ number, name, kind, excerpt }) => ({ number, name, kind, excerpt })) });
    }
    const transcript = url.searchParams.get("transcript") === "1";
    if (process.env.STUDYBRIDGE_HISTORY_PAGING === "off") {
      if (transcript) return sendError(res, 409, "Full chat history is unavailable.");
      if (url.searchParams.has("before")) return sendError(res, 409, "请刷新对话。");
      return sendJson(res, 200, { messages: await chatMessagesForDisplay(user.id, courseId, conversationId) });
    }
    const before = url.searchParams.get("before");
    const page = await messagePage(db, user.id, courseId, conversationId, before);
    if (transcript) {
      // Return only visible text and attachment labels. Never hydrate original files
      // or expose study attempts, hidden prompt content, URLs or inline data here.
      res.setHeader("Cache-Control", "private, no-store");
      return sendJson(res, 200, {
        transcript: { userId: user.id, courseId, conversationId }, pageBefore: before, nextBefore: page.nextBefore,
        messages: page.messages.map(({ id, role, createdAt, content, displayText, attachments, fileReferences }) => ({
          id, role, createdAt, text: displayText ?? content,
          files: [...(attachments || []), ...(fileReferences || [])].map(file => file.name).filter(Boolean)
        }))
      });
    }
    const messages = await displayAttachments(user.id, courseId, page.messages);
    return sendJson(res, 200, { messages, ...(before ? { pageBefore: before } : {}),
      ...(page.nextBefore ? { nextBefore: page.nextBefore } : {}) });
  }

  async function citation(res, url, user, courseId, childId) {
    res.setHeader("Cache-Control", "private, no-store");
    const selected = selection(url.searchParams);
    const job = await studyJobs.get(user.id, courseId, childId);
    if (!job || job.conversationId !== selected.conversation || !await db.getConversation(user.id, courseId, job.conversationId))
      return sendError(res, 404, "找不到这条出处。");
    const { source, view } = await studyJobs.citation(job, selected);
    if (url.searchParams.get("pdf") !== "1") return sendJson(res, 200, view);
    if (!view.pdf) return sendError(res, 404, "原始 PDF 暂不可用。");
    const original = await studyVisual(job, source).catch((error) => {
      if (error.materialIssue === "missing" || /material is missing/i.test(error.message)) return null;
      throw error;
    });
    if (!original?.dataUrl?.startsWith("data:application/pdf;base64,")) return sendError(res, 404, "原始 PDF 暂不可用。");
    const bytes = Buffer.from(original.dataUrl.slice("data:application/pdf;base64,".length), "base64");
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": bytes.length, "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox" });
    return res.end(bytes);
  }

  async function image(res, url, user, courseId, childId) {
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

  return async function handleCourse(req, res, url, method) {
    let courseId, child, childId, routedMaterial;
    if (url.pathname === "/api/course-materials" && method === "POST") {
      routedMaterial = await courseWrites.routePdf(req, res);
      if (!routedMaterial) return;
      courseId = routedMaterial.courseId;
      child = "documents";
    } else {
      const match = url.pathname.match(/^\/api\/courses\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/);
      if (!match) return sendError(res, 404, "API route not found.");
      [, courseId, child, childId] = match;
    }
    // Revalidate the session and course after a potentially slow PDF parse.
    const user = await requireUser(req, res);
    if (!user) return;
    const course = await getChatCourse(user.id, courseId);
    if (!course) return sendError(res, 404, "Course not found.");
    if (course.chatType === "general" && ((!child && method === "DELETE") || (child === "documents" && method !== "GET"))) {
      return sendError(res, 403, "General chat is not a course. Upload attachments with a chat message instead.");
    }
    if (!child && method === "DELETE") return courseWrites.removeCourse(res, user, courseId);
    if (child === "archive" && !childId && method === "PUT") return courseWrites.archive(req, res, user, courseId, course);
    if (child === "history" && !childId && method === "GET") return courseHistory(res, url, user, courseId, course);

    if (child === "notes" && !childId && method === "POST") return noteWrites.create(req, res, user, courseId, course);
    if (child === "note-original" && childId && method === "GET") return original(res, user.id, courseId, childId);
    if (child === "note-title" && childId && method === "PUT") return noteWrites.rename(req, res, user, courseId, childId);
    if (child === "note-paper" && childId && method === "PUT") return noteWrites.changePaper(req, res, user, courseId, childId);
    if ((child === "note-source" || child === "notes") && childId) return note(req, res, url, method, user, courseId, child, childId);
    if (child === "learning-loop") return learning(req, res, url, method, user, courseId, course, childId);

    if (child === "documents" && method === "GET") {
      if (childId) {
        const document = await db.readDocumentContent(user.id, courseId, childId);
        if (!document) return sendError(res, 404, "Document not found.");
        return sendJson(res, 200, { document });
      }
      const summary = url.searchParams.get("summary") === "1";
      return sendJson(res, 200, { documents: await db.listDocuments(user.id, courseId, { summary }) });
    }
    if (child === "documents" && method === "POST") return courseWrites.upload(req, res, user, courseId, course, routedMaterial);

    if (child === "documents" && childId && (method === "PUT" || method === "PATCH")) return courseWrites.edit(req, res, user, courseId, childId);

    if (child === "documents" && childId && method === "DELETE") return courseWrites.removeDocument(res, user, courseId, childId);

    if (child === "conversations") {
      if (course.chatType === "general") return sendError(res, 400, "主聊天不属于课程对话目录。");
      if (method === "GET" && !childId) return sendJson(res, 200, { conversations: await db.listConversations(user.id, courseId) });
      if (method === "POST" && !childId) return chatWrites.createConversation(req, res, user, courseId, course);
      if (method === "DELETE" && childId) return chatWrites.deleteConversation(res, user, courseId, childId);
      if (method === "PATCH" && childId) return chatWrites.renameConversation(req, res, user, courseId, course, childId);
    }
    if (child === "chat-summary" && !childId && method === "POST") return chatWrites.summarize(req, res, user, courseId, course);
    if (method === "GET" && (child === "file-library" || child === "messages" || (child === "study-jobs" && !childId))) {
      return conversation(res, url, user, courseId, course, child);
    }
    if (child === "study-source" && childId && method === "GET") return citation(res, url, user, courseId, childId);
    if (child === "study-jobs" && childId) {
      const job = await studyJobs.get(user.id, courseId, childId);
      if (!job || !await db.getConversation(user.id, courseId, job.conversationId)) return sendError(res, 404, "任务不存在。");
      trace.link(job.id);
      if (method === "GET") return sendJson(res, 200, { job: await studyJobs.publicJob(job) });
      if (method === "POST") return chatWrites.taskAction(req, res, job);
    }
    if (child === "attachments" && childId && method === "GET") return image(res, url, user, courseId, childId);
    if (child === "chat" && method === "POST") return chatWrites.send(req, res, user, courseId, course);
    return sendError(res, 404, "API route not found.");
  };
}

module.exports = { createCourseApi };
