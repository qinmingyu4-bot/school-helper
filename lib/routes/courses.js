"use strict";

const crypto = require("crypto");
const path = require("path");
const uploadLimits = require("../../public/upload-limits");
const { createId } = require("../security");
const { bytes: storedBytes, documentBytes } = require("../storage-quota");
const { imageData } = require("../study-figures");
const NEXT = require("./next");

module.exports = function createCoursesRoutes({
  chatMessagesForDisplay, classNoteImports, cleanAttachmentName, compactDocumentText, db, decodeBase64Data,
  extractOfficeText, extractUploadedText, getChatCourse, hasUploadedFile, learningLoop,
  normalizeUploadBody, officeKind, privateBeta, readJson, readStudyPdf, requireUser, routeStudy,
  scheduleCourseName, sendError, sendJson, storageQuota, studyIndex, studyJobs, uploadedDocumentType,
  uploadedFilePlaceholder, usage
}) {
  return async function routeCourses(req, res, url, method) {
    if (url.pathname === "/api/courses" && method === "GET") {
      const user = await requireUser(req, res);
      if (!user) return;
      if (privateBeta && !user.betaSampleCoursesAdded) {
        await require("../beta-sample-courses").ensureBetaSampleCourses(db.local, user.id);
      }
      const archived = url.searchParams.get("archived") === "true";
      const courses = (await db.listCourses(user.id)).filter((course) => Boolean(course.archivedAt) === archived);
      return sendJson(res, 200, { courses });
    }

    if (url.pathname === "/api/courses" && method === "POST") {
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

    if (url.pathname==="/api/note-imports" && method==="GET") {
      const user=await requireUser(req,res); if(!user)return;
      res.setHeader("Cache-Control","private, no-store");
      return sendJson(res,200,{imports:await classNoteImports.list(user.id)});
    }
    const importMatch = url.pathname.match(/^\/api\/note-imports\/([0-9a-f-]{36})$/i);
    if (importMatch) {
      const user=await requireUser(req,res);
      if (!user) return;
      const id=importMatch[1];
      res.setHeader("Cache-Control","private, no-store");
      if(method==="POST") {
        if(req.headers["content-type"]!=="application/octet-stream") return sendError(res,415,"Expected a file.");
        const name=cleanAttachmentName(url.searchParams.get("name"));
        return sendJson(res,202,await classNoteImports.submit(user,id,name,req,Number(req.headers["content-length"])));
      }
      if(method==="GET") return sendJson(res,200,await classNoteImports.status(user.id,id));
      if(method==="PATCH") {
        const {courseId}=await readJson(req,4096);
        return sendJson(res,202,await classNoteImports.choose(user.id,id,courseId));
      }
      if(method==="DELETE") {await classNoteImports.dismiss(user.id,id);return sendJson(res,200,{removed:true});}
      return sendError(res,405,"Method not allowed.");
    }
    if (url.pathname === "/api/note-import" && method === "POST") {
      if (!await requireUser(req,res)) return;
      const input = normalizeUploadBody(await readJson(req,uploadLimits.courseRequestBytes));
      const name = cleanAttachmentName(input.fileName);
      const socket = privateBeta ? "/run/studybridge-notes-beta.sock" : "/run/studybridge-notes-main.sock";
      const pdf = await require("../note-import").convertOffice(name,decodeBase64Data(input.fileData),socket);
      res.setHeader("Cache-Control","private, no-store");
      return sendJson(res,200,{fileName:name.replace(/\.[^.]+$/, ".pdf"),fileType:"application/pdf",fileSize:pdf.length,fileData:"data:application/pdf;base64,"+pdf.toString("base64")});
    }

    let courseMatch = url.pathname.match(/^\/api\/courses\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/);
    let routedMaterial = null;
    if (url.pathname === "/api/course-materials" && method === "POST") {
      const user = await requireUser(req, res);
      if (!user) return;
      const body = normalizeUploadBody(await readJson(req, uploadLimits.courseRequestBytes));
      if (!body.fileData || uploadedDocumentType(body) !== "PDF") return sendError(res, 400, "Please upload a PDF.");
      let sourcePdf;
      try { sourcePdf = await readStudyPdf(decodeBase64Data(body.fileData), cleanAttachmentName(body.fileName || "Course PDF"), uploadLimits.courseFileBytes); }
      catch (error) { return sendError(res, /too large/i.test(error.message) ? 413 : 400, error.message); }
      const courses = (await db.listCourses(user.id)).filter(c => c.chatType !== "general" && c.name !== "Schedule & Deadlines");
      const match = require("../course-material-routing").resolve(courses, body.fileName, sourcePdf.text);
      const selected = body.courseId ? courses.find(c => c.id === body.courseId) : courses.find(c => c.id === match.courseId);
      if (body.courseId && !selected) return sendError(res, 404, "Course not found.");
      if (!selected) return sendJson(res, 200, { needsCourse: true, ...match });
      routedMaterial = { body, sourcePdf };
      courseMatch = [url.pathname, selected.id, "documents"];
    }

    if (courseMatch) {
      const user = await requireUser(req, res);
      if (!user) return;
      const courseId = courseMatch[1];
      const child = courseMatch[2];
      const childId = courseMatch[3];
      const course = await getChatCourse(user.id, courseId);
      if (!course) return sendError(res, 404, "Course not found.");
      if (course.chatType === "general" && ((!child && method === "DELETE") || (child === "documents" && method !== "GET"))) {
        return sendError(res, 403, "General chat is not a course. Upload attachments with a chat message instead.");
      }

      if (child === "notes" && !childId && method === "POST") {
        if (course.chatType === "general" || course.name === scheduleCourseName) return sendError(res, 403, "Choose a course to create a note.");
        const body = await readJson(req, 4096);
        const title = typeof body?.title === "string" ? body.title.trim().slice(0, 160) : "";
        const paperTemplate=body?.paperTemplate===undefined ? "plain" : body.paperTemplate;
        if(!require("../../public/course-notes-model").paperTypes.includes(paperTemplate)) return sendError(res,400,"Invalid paper template.");
        const requestId = body?.requestId;
        if (requestId !== undefined && (typeof requestId !== "string" || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId))) {
          return sendError(res, 400, "Invalid notebook request ID.");
        }
        const id = requestId ? "doc_blank_" + crypto.createHash("sha256").update(JSON.stringify([user.id, courseId, requestId])).digest("hex") : createId("doc");
        const record = { id, userId: user.id, courseId, title: title || "Blank note",
          text: "", type: "Note", blankNote: true, sourcePageCount: 1, paperTemplate,
          ...(body?.orientation === "landscape" ? { blankOrientation: "landscape" } : {}) };
        try {
          const document = await db.createDocument(record, requestId ? {courseGuard:course} : undefined);
          return sendJson(res, 201, { document });
        } catch (error) {
          if (!requestId || !["DocumentExists", "TransactionCanceledException"].includes(error.code)) throw error;
          const document = await db.getDocumentHeader(user.id, courseId, id);
          if (!document?.blankNote) throw error;
          return sendJson(res, 200, { document, reused: true });
        }
      }

      if(child==="note-original" && childId && method==="GET") {
        const document=await db.getDocumentHeader(user.id,courseId,childId);
        if(!document?.originalFileName) return sendError(res,404,"Original file unavailable.");
        const stored=await db.readMaterial(user.id,courseId,`DOCFILE#${childId}#${document.originalIsPdf?'PDF':'ORIGINAL'}`);
        if(!stored) return sendError(res,404,"Original file unavailable.");
        const bytes=document.originalIsPdf?decodeBase64Data(stored.dataUrl):Buffer.from(stored.data,"base64");
        const name=document.originalFileName;
        res.writeHead(200,{"Content-Type":stored.mime,"Content-Length":bytes.length,"Cache-Control":"private, no-store",
          "Content-Disposition":`attachment; filename="original.${path.extname(name).slice(1).toLowerCase()}"; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g,"%27")}`});
        return res.end(bytes);
      }

      if(child==="note-paper" && childId && method==="PUT") {
        const body=await readJson(req,2048);
        const updated=await require("../course-notes").create(db).setPaper(user.id,courseId,childId,body?.paperTemplate,body?.expected);
        return sendJson(res,200,{paperTemplate:updated.paperTemplate});
      }

      if (["note-source", "notes"].includes(child) && childId) {
        res.setHeader("Cache-Control", "private, no-store");
        const courseNotes = require("../course-notes");
        const document = await db.getDocumentHeader(user.id, courseId, childId);
        if (!courseNotes.isNoteSource(document)) return sendError(res, 404, "Note source not found.");
        if (child === "note-source" && method === "GET") {
          let bytes;
          if (document.blankNote) bytes = await courseNotes.blankPdf(document.blankOrientation,document.sourcePageCount || 1,document.paperTemplate);
          else {
            const source = await db.readMaterial(user.id, courseId, `DOCFILE#${childId}#PDF`);
            if (!source?.dataUrl) return sendError(res, 404, "PDF not found.");
            bytes = Buffer.from(source.dataUrl.split(",")[1], "base64");
          }
          res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": bytes.length, "Content-Disposition": "inline" });
          return res.end(bytes);
        }
        const notes = courseNotes.create(db);
        if (child === "notes" && method === "POST") {
          const body = await readJson(req,4096);
          return sendJson(res,201,{page:await notes.appendPage(user.id,courseId,childId,body.expectedPages)});
        }
        if (child === "notes" && method === "GET" && url.searchParams.get("all") === "true") return sendJson(res, 200, await notes.readAll(user.id, courseId, childId));
        const page = Number(url.searchParams.get("page"));
        if (!Number.isInteger(page) || page < 1 || page > (document.sourcePageCount || 10000)) return sendError(res, 400, "Invalid page.");
        if (child === "notes" && method === "GET") return sendJson(res, 200, await notes.read(user.id, courseId, childId, page));
        if (child === "notes" && method === "PUT") return sendJson(res, 200, await notes.save(user.id, courseId, childId, page, await readJson(req, 300000)));
        return sendError(res, 405, "Method not allowed.");
      }

      if (child === "archive" && !childId && method === "PUT") {
        if (course.chatType === "general" || course.name === scheduleCourseName) return sendError(res, 400, "请先选择一门课程。");
        const body = await readJson(req, 4096);
        if (!body || typeof body.archived !== "boolean") return sendError(res, 400, "课程存档状态无效。");
        const updated = await db.setCourseArchived(user.id, courseId, body.archived);
        return updated ? sendJson(res, 200, { course: updated }) : sendError(res, 404, "Course not found.");
      }

      if (child === "history" && !childId && method === "GET") {
        if (!course.archivedAt) return sendError(res, 409, "这门课程尚未存档。");
        const documentId = url.searchParams.get("documentId");
        if (documentId) {
          const document = (await db.listDocuments(user.id, courseId)).find((item) => item.id === documentId);
          if (!document?.hasSourcePdf) return sendError(res, 404, "Document not found.");
          const pdf = await db.readMaterial(user.id, courseId, `DOCFILE#${document.id}#PDF`);
          const bytes = decodeBase64Data(pdf.dataUrl);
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
      }

      if (child === "learning-loop") {
        if (course.chatType === "general" || course.name === "Schedule & Deadlines") return sendError(res, 400, "请先选择一门课程。");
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

      if (!child && method === "DELETE") {
        for (const conversation of await db.listConversations(user.id, courseId)) await studyJobs.cancelConversation(user.id, courseId, conversation.id);
        studyIndex.invalidate(user.id, courseId);
        await db.deleteCourse(user.id, courseId);
        return sendJson(res, 200, { ok: true });
      }

      if (child === "documents" && method === "GET") {
        if (childId) {
          const document = await db.readDocumentContent(user.id, courseId, childId);
          if (!document) return sendError(res, 404, "Document not found.");
          return sendJson(res, 200, { document });
        }
        const summary = url.searchParams.get("summary") === "1";
        return sendJson(res, 200, { documents: await db.listDocuments(user.id, courseId, { summary }) });
      }
      if (child === "documents" && method === "POST") {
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
        const document = await storageQuota.withUpload(user, (original ? storedBytes(original) : 0) + documentBytes(record), async () => {
          if (original) await db.writeMaterial(user.id, courseId, originalId, original);
          try { return await db.createDocument(record); }
          catch (error) {
            if (original) await db.deleteMaterials(user.id, courseId, originalId).catch(() => {});
            throw error;
          }
        });
        setImmediate(() => void studyIndex.prepare(user.id, courseId, { id: `doc:${document.id}`, name: document.title, text: document.text, sourcePages: document.sourcePages }).catch(() => {}));
        if (uploadedFile && course.name !== scheduleCourseName && body.type !== "Schedule") usage.reached("material");
        if (unreadable) usage.outcome(422, "UPLOAD_PARSE");
        return sendJson(res, 201, { document, ...(routedMaterial ? { courseId, courseName: course.name } : {}) });
      }
      if (child === "documents" && childId && (method === "PUT" || method === "PATCH")) {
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
        setImmediate(() => void studyIndex.prepare(user.id, courseId, { id: `doc:${document.id}`, name: document.title, text: document.text, sourcePages: document.sourcePages }).catch(() => {}));
        return sendJson(res, 200, { document });
      }
      if (child === "documents" && childId && method === "DELETE") {
        studyIndex.invalidate(user.id, courseId);
        await db.deleteMaterials(user.id, courseId, `STUDYINDEX#${require("../material-files").hash(JSON.stringify(`doc:${childId}`))}#`);
        await db.deleteDocument(user.id, courseId, childId);
        return sendJson(res, 200, { ok: true });
      }
      return routeStudy(req, res, url, method, { course, courseId, child, childId, user });
    }

    return NEXT;
  };
};
