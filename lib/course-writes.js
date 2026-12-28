"use strict";
const { scheduleCourseName, isStudyCourse } = require("./course-directory");
const { createId } = require("./security");
const { isZip, readCourseZip } = require("./chat-zip");
const { imageData } = require("./study-figures");
const { bytes: storedBytes, documentBytes } = require("./storage-quota");
const uploadLimits = require("../shared/files").uploadLimits;

function createCourseWrites({
  db, usage, defer = setImmediate, studyIndex, studyJobs, storageQuota, requireUser, readJson, sendJson, sendError,
  normalizeUploadBody, uploadedDocumentType, readStudyPdf, decodeBase64Data,
  cleanAttachmentName, officeKind, hasUploadedFile, extractOfficeText, compactDocumentText,
  extractUploadedText, uploadedFilePlaceholder, zipReaders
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
    const courses = await db.listCourses(user.id);
    if (body.courseId) {
      const selected = courses.find(course => course.id === body.courseId);
      if (!isStudyCourse(selected)) return sendError(res, 404, "Course not found.");
      return { body, sourcePdf, courseId: selected.id };
    }
    const match = require("./course-material-routing").resolve(courses, body.fileName, sourcePdf.text);
    if (!match.courseId) return sendJson(res, 200, { needsCourse: true, ...match });
    return { body, sourcePdf, courseId: match.courseId };
  }

  async function archive(req, res, user, courseId, course) {
    if (!isStudyCourse(course)) return sendError(res, 400, "请先选择一门课程。");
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

  async function importZip(res, user, course, body, bytes) {
    const archiveName = cleanAttachmentName(body.fileName);
    const files = await readCourseZip(bytes, archiveName, zipReaders);
    const materials = [];
    const records = files.map(file => {
      const id = createId("doc");
      const pdf = file.kind === "pdf";
      const figures = file.kind === "image" ? [{ label: "Original image", dataUrl: file.dataUrl }] : file.figures;
      if (pdf) materials.push({ id: `DOCFILE#${id}#PDF`, value: file });
      else if (figures?.length) materials.push({ id: `DOCFILE#${id}#FIGURES`,
        value: { name: file.name, figures, figureCount: figures.length } });
      return {
        id, userId: user.id, courseId: course.id, title: file.name, archiveName, uploadedMaterial: true,
        type: uploadedDocumentType({ fileName: file.name, fileType: file.mime }),
        text: file.text || `This material contains ${figures.length} embedded image(s) and no extracted text.`,
        ...(pdf ? { hasSourcePdf: true, sourcePageCount: file.pages || null, sourcePages: file.sourcePages || [] } : {}),
        ...(figures?.length ? { figureCount: figures.length } : {}),
        ...(file.omittedFigures ? { omittedFigures: file.omittedFigures } : {})
      };
    });
    const size = records.reduce((total, doc) => total + documentBytes(doc), 0)
      + materials.reduce((total, file) => total + storedBytes(file.value), 0);
    const documents = await storageQuota.withUpload(user, size,
      () => db.createDocuments(records, { courseGuard: course, materials }));
    for (const doc of documents) index(user.id, course.id, doc);
    usage.reached("material");
    return sendJson(res, 201, {
      archive: { imported: documents.length, skipped: files[0].zipSkipped || 0 },
      documents: documents.map(({ id, title, type }) => ({ id, title, type }))
    });
  }

  async function upload(req, res, user, courseId, course, routedMaterial) {
    const body = routedMaterial?.body || normalizeUploadBody(await readJson(req, uploadLimits.courseRequestBytes));
    // Routed PDFs already passed readStudyPdf's byte checks. All other
    // uploads reuse the same decoded bytes for both sizing and extraction.
    const parsed = routedMaterial?.sourcePdf;
    const bytes = body.fileData && !parsed ? decodeBase64Data(body.fileData) : null;
    if (body.fileData) {
      const size = parsed?.size ?? bytes?.length;
      if (!size) return sendError(res, 400, "上传文件为空，请重新选择文件。");
      if (size > uploadLimits.courseFileBytes) return sendError(res, 413, "课程资料单文件最大支持 50 MB，请拆分后上传。");
    }
    if (bytes && isZip(body.fileName, String(body.fileType).trim().toLowerCase())) {
      if (!isStudyCourse(course)) return sendError(res, 400, "请先选择一门课程。");
      return importZip(res, user, course, body, bytes);
    }
    const title = String(body.title || body.fileName || "Course note").trim().slice(0, 160);
    let text, sourcePdf, unreadable = false;
    const media = {};
    const office = officeKind(body.fileName, body.fileType);
    const uploadedFile = hasUploadedFile(body);
    const type = uploadedFile ? uploadedDocumentType(body) : String(body.type || "Note").slice(0, 60);
    if (course.name === scheduleCourseName || body.type === "Schedule") usage.feature("schedule");
    try {
      if (body.fileData && type === "PDF") {
        sourcePdf = parsed || await readStudyPdf(bytes, cleanAttachmentName(body.fileName || title), uploadLimits.courseFileBytes);
        text = sourcePdf.text;
      } else if (body.fileData && office) {
        text = extractOfficeText(bytes, office, compactDocumentText, uploadLimits.courseFileBytes, media);
      } else if (body.fileData && type === "Image") {
        text = compactDocumentText(body.text || body.fileText || "");
        const dataUrl = imageData(bytes);
        if (dataUrl) Object.assign(media, { figures: [{ label: "Original image", dataUrl }], figureCount: 1 });
      } else text = body.fileData ? await extractUploadedText(body, compactDocumentText, uploadLimits.courseFileBytes, bytes) : compactDocumentText(body.text);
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
      type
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
    const previous = await db.getDocument(user.id, courseId, childId);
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
