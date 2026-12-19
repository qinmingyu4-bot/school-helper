"use strict";
const { createId } = require("./security");
const { imageData } = require("./study-figures");
const { bytes: storedBytes, documentBytes } = require("./storage-quota");
const uploadLimits = require("../public/upload-limits");

function createCourseWrites({
  db, usage, defer = setImmediate, studyIndex, studyJobs, storageQuota, requireUser, readJson, sendJson, sendError,
  scheduleCourseName, normalizeUploadBody, uploadedDocumentType, readStudyPdf, decodeBase64Data,
  cleanAttachmentName, officeKind, hasUploadedFile, extractOfficeText, compactDocumentText,
  extractUploadedText, uploadedFilePlaceholder
}) {
  function index(userId, courseId, document) {
    const { id, title, text, sourcePages } = document;
    defer(() => studyIndex.prepare(userId, courseId, { id: `doc:${id}`, name: title, text, sourcePages }).catch(() => {}));
  }

  async function create(req, res) {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = await readJson(req);
    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) return sendError(res, 400, "Course name is required.");
    const course = await db.createCourse({
      id: createId("course"),
      userId: user.id,
      name,
      term: String(body.term || "Current term").slice(0, 80)
    });
    if (name === scheduleCourseName) usage.feature("schedule");
    else usage.reached("course");
    return sendJson(res, 201, { course });
  }

  async function routePdf(req, res) {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = normalizeUploadBody(await readJson(req, uploadLimits.courseRequestBytes));
    if (!body.fileData || uploadedDocumentType(body) !== "PDF") return sendError(res, 400, "Please upload a PDF.");
    let sourcePdf;
    try { sourcePdf = await readStudyPdf(decodeBase64Data(body.fileData), cleanAttachmentName(body.fileName || "Course PDF"), uploadLimits.courseFileBytes); }
    catch (error) { return sendError(res, /too large/i.test(error.message) ? 413 : 400, error.message); }
    const courses = (await db.listCourses(user.id)).filter(c => c.chatType !== "general" && c.name !== "Schedule & Deadlines");
    const match = require("./course-material-routing").resolve(courses, body.fileName, sourcePdf.text);
    const selected = body.courseId ? courses.find(c => c.id === body.courseId) : courses.find(c => c.id === match.courseId);
    if (body.courseId && !selected) return sendError(res, 404, "Course not found.");
    if (!selected) return sendJson(res, 200, { needsCourse: true, ...match });
    return { body, sourcePdf, courseId: selected.id };
  }

  async function archive(req, res, user, courseId, course) {
    if (course.chatType === "general" || course.name === scheduleCourseName) return sendError(res, 400, "请先选择一门课程。");
    const body = await readJson(req, 4096);
    if (!body || typeof body.archived !== "boolean") return sendError(res, 400, "课程存档状态无效。");
    const updated = await db.setCourseArchived(user.id, courseId, body.archived);
    return updated ? sendJson(res, 200, { course: updated }) : sendError(res, 404, "Course not found.");
  }

  async function removeCourse(res, user, courseId) {
    for (const conversation of await db.listConversations(user.id, courseId)) await studyJobs.cancelConversation(user.id, courseId, conversation.id);
    studyIndex.invalidate(user.id, courseId);
    await db.deleteCourse(user.id, courseId);
    return sendJson(res, 200, { ok: true });
  }

  async function upload(req, res, user, courseId, course, routedMaterial) {
    const body = routedMaterial?.body || normalizeUploadBody(await readJson(req, uploadLimits.courseRequestBytes));
    if (body.fileData) {
      const size = decodeBase64Data(body.fileData).length;
      if (!size) return sendError(res, 400, "上传文件为空，请重新选择文件。");
      if (size > uploadLimits.courseFileBytes) return sendError(res, 413, "课程资料单文件最大支持 50 MB，请拆分后上传。");
    }
    const title = String(body.title || body.fileName || "Course note").trim().slice(0, 160);
    let text, sourcePdf, unreadable = false;
    const media = {};
    const office = officeKind(body.fileName, body.fileType);
    const uploadedFile = hasUploadedFile(body);
    if (course.name === scheduleCourseName || body.type === "Schedule") usage.feature("schedule");
    try {
      if (body.fileData && uploadedDocumentType(body) === "PDF") {
        sourcePdf = routedMaterial?.sourcePdf || await readStudyPdf(decodeBase64Data(body.fileData), cleanAttachmentName(body.fileName || title), uploadLimits.courseFileBytes);
        text = sourcePdf.text;
      } else if (body.fileData && office) {
        text = extractOfficeText(decodeBase64Data(body.fileData), office, compactDocumentText, uploadLimits.courseFileBytes, media);
      } else if (body.fileData && uploadedDocumentType(body) === "Image") {
        text = compactDocumentText(body.text || body.fileText || "");
        const dataUrl = imageData(decodeBase64Data(body.fileData));
        if (dataUrl) Object.assign(media, { figures: [{ label: "Original image", dataUrl }], figureCount: 1 });
      } else text = body.fileData ? await extractUploadedText(body, compactDocumentText, uploadLimits.courseFileBytes) : compactDocumentText(body.text);
    } catch (error) {
      if (uploadedFile && !/too large|empty|support is still installing/i.test(error.message || "")) {
        unreadable = true;
        text = uploadedFilePlaceholder(body, error.message);
      } else {
        return sendError(res, 400, error.message);
      }
    }
    if (!text && media.figureCount) text = `This material contains ${media.figureCount} embedded image(s) and no extracted text.`;
    if (!text && uploadedFile) {
      unreadable = true;
      text = uploadedFilePlaceholder(body);
    }
    if (!text) {
      return sendError(res, 400, "Document text is required.");
    }
    const documentId = createId("doc");
    const original = sourcePdf || (media.figureCount ? { name: cleanAttachmentName(body.fileName || title), ...media } : null);
    const originalId = ["DOCFILE", documentId, sourcePdf ? "PDF" : "FIGURES"].join("#");
    const record = {
      id: documentId,
      userId: user.id,
      courseId,
      title,
      text,
      uploadedMaterial: uploadedFile,
      ...(media.figureCount ? { figureCount: media.figureCount } : {}),
      ...(media.omittedFigures ? { omittedFigures: media.omittedFigures } : {}),
      ...(sourcePdf ? { hasSourcePdf: true, sourcePageCount: sourcePdf.pages || null, sourcePages: sourcePdf.sourcePages || [] } : {}),
      type: uploadedFile ? uploadedDocumentType(body) : String(body.type || "Note").slice(0, 60)
    };
    const document = await storageQuota.withUpload(user, (original ? storedBytes(original) : 0) + documentBytes(record),
      () => db.createDocument(record, { courseGuard: course, materials: original ? [{ id: originalId, value: original }] : [] }));
    index(user.id, courseId, document);
    if (uploadedFile && course.name !== scheduleCourseName && body.type !== "Schedule") usage.reached("material");
    if (unreadable) usage.outcome(422, "UPLOAD_PARSE");
    return sendJson(res, 201, { document, ...(routedMaterial ? { courseId, courseName: course.name } : {}) });
  }

  async function edit(req, res, user, courseId, childId) {
    const body = await readJson(req);
    const title = String(body.title || "Course note").trim().slice(0, 160);
    let text;
    try {
      text = compactDocumentText(body.text);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    if (!title || !text) return sendError(res, 400, "Document title and text are required.");
    const previous = (await db.listDocuments(user.id, courseId)).find((item) => item.id === childId);
    if (!previous) return sendError(res, 404, "Document not found.");
    const changedText = previous.text !== text;
    const discardOriginal = changedText && !previous.originalFileName &&
      (previous.hasSourcePdf || previous.figureCount || previous.omittedFigures);
    const patch = {
      title,
      text,
      ...(changedText && previous.originalFileName ? { sourcePages: [] } : {}),
      ...(discardOriginal ? { hasSourcePdf: false, sourcePages: [], figureCount: 0, omittedFigures: 0 } : {}),
      uploadedMaterial: previous.uploadedMaterial ?? (previous.hasSourcePdf || documentBytes(previous) > 0),
      type: String(body.type || "Note").slice(0, 60)
    };
    const originalId = ["DOCFILE", childId, previous.hasSourcePdf ? "PDF" : "FIGURES"].join("#");
    const document = await storageQuota.withUpload(user, documentBytes({ ...previous, ...patch }), async () => {
      const updated = await db.updateDocument(user.id, courseId, childId, patch, previous.updatedAt);
      if (updated && discardOriginal) await db.deleteMaterials(user.id, courseId, originalId);
      return updated;
    }, { courseId, documentId: childId, ...(discardOriginal ? { id: originalId } : {}) });
    if (!document) return sendError(res, 404, "Document not found.");
    studyIndex.invalidate(user.id, courseId);
    index(user.id, courseId, document);
    return sendJson(res, 200, { document });
  }

  async function removeDocument(res, user, courseId, childId) {
    studyIndex.invalidate(user.id, courseId);
    await db.deleteDocument(user.id, courseId, childId);
    return sendJson(res, 200, { ok: true });
  }

  return { create, routePdf, archive, removeCourse, upload, edit, removeDocument };
}

module.exports = { createCourseWrites };
