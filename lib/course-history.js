"use strict";
const { readCourseOriginal } = require("./course-original");

function createCourseHistory({ db, sendError, sendJson, decodeBase64Data, chatMessagesForDisplay }) {
  return async function courseHistory(res, url, user, courseId, course) {
    if (!course.archivedAt) return sendError(res, 409, "这门课程尚未存档。");
    const documentId = url.searchParams.get("documentId");
    if (documentId) {
      const document = await db.getDocumentHeader(user.id, courseId, documentId);
      if (!document?.hasSourcePdf) return sendError(res, 404, "Document not found.");
      const pdf = await readCourseOriginal(db, user.id, courseId, document.id, true, decodeBase64Data);
      if (!pdf) return sendError(res, 404, "PDF not found.");
      const { bytes } = pdf;
      res.writeHead(200, { "content-type": "application/pdf", "content-length": bytes.length,
        "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(document.title)}` });
      return res.end(bytes);
    }
    const conversationId = url.searchParams.get("conversationId");
    if (conversationId !== null) {
      if (!await db.getConversation(user.id, courseId, conversationId)) return sendError(res, 404, "Conversation not found.");
      return sendJson(res, 200, { messages: await chatMessagesForDisplay(user.id, courseId, conversationId, Infinity) });
    }
    const [documents, conversations] = await Promise.all([db.listDocuments(user.id, courseId), db.listConversations(user.id, courseId)]);
    return sendJson(res, 200, { course, documents: documents.filter((item) =>
      String(item.type || "").toLowerCase() !== "schedule" && !/^\[SCHEDULE[_ ]ITEM\]/.test(item.title || "")), conversations });
  };
}

module.exports = { createCourseHistory };
