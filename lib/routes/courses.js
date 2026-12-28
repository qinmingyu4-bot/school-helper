"use strict";
const uploadLimits = require("../../shared/files").uploadLimits;
const { NEXT } = require("./dispatch");

function createCoursesRoute({
  getCourseDirectory, courseWrites, requireUser, sendJson, classNoteImports, noteWrites,
  normalizeUploadBody, readJson, cleanAttachmentName, privateBeta, decodeBase64Data, handleCourse
}) {
  return async function route(req, res, url, method) {
    if (url.pathname === "/api/courses" && method === "GET") return getCourseDirectory(req, res, url);

    if (url.pathname === "/api/courses" && method === "POST") return courseWrites.create(req, res);

    if (url.pathname==="/api/note-imports" && method==="GET") {
      const user=await requireUser(req,res); if(!user)return;
      res.setHeader("Cache-Control","private, no-store");
      return sendJson(res,200,{imports:await classNoteImports.list(user.id)});
    }
    const importMatch = url.pathname.match(/^\/api\/note-imports\/([0-9a-f-]{36})$/i);
    if (importMatch) return noteWrites.handleImport(req, res, url, method, importMatch[1]);
    if (url.pathname === "/api/note-import" && method === "POST") {
      if (!await requireUser(req,res)) return;
      const input = normalizeUploadBody(await readJson(req,uploadLimits.courseRequestBytes));
      const name = cleanAttachmentName(input.fileName);
      const socket = privateBeta ? "/run/studybridge-notes-beta.sock" : "/run/studybridge-notes-main.sock";
      const pdf = await require("../note-import").convertOffice(name,decodeBase64Data(input.fileData),socket);
      res.setHeader("Cache-Control","private, no-store");
      return sendJson(res,200,{fileName:name.replace(/\.[^.]+$/, ".pdf"),fileType:"application/pdf",fileSize:pdf.length,fileData:"data:application/pdf;base64,"+pdf.toString("base64")});
    }

    if (url.pathname.startsWith("/api/courses/") || (url.pathname === "/api/course-materials" && method === "POST")) {
      return handleCourse(req, res, url, method);
    }
    return NEXT;
  };
}

module.exports = { createCoursesRoute };
