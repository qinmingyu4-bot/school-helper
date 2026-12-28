"use strict";
const { isStudyCourse } = require("./course-directory");
const crypto = require("node:crypto");
const { createId } = require("./security");
const model = require("../shared/workspace").courseNotesModel;

function createNoteWrites({
  db, notes, classNoteImports, requireUser, cleanAttachmentName, readJson, sendJson, sendError
}) {
  async function handleImport(req, res, url, method, id) {
    const user=await requireUser(req,res);
    if (!user) return;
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

  async function create(req, res, user, courseId, course) {
    if (!isStudyCourse(course)) return sendError(res, 403, "Choose a course to create a note.");
    const body = await readJson(req, 4096);
    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 160) : "";
    const paperTemplate=body?.paperTemplate===undefined ? "plain" : body.paperTemplate;
    if(!model.paperTypes.includes(paperTemplate)) return sendError(res,400,"Invalid paper template.");
    const requestId = body?.requestId;
    if (requestId !== undefined && (typeof requestId !== "string" || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId))) {
      return sendError(res, 400, "Invalid notebook request ID.");
    }
    const id = requestId ? "doc_blank_" + crypto.createHash("sha256").update(JSON.stringify([user.id, courseId, requestId])).digest("hex") : createId("doc");
    const record = { id, userId: user.id, courseId, title: title || "Blank note",
      text: "", type: "Note", blankNote: true, sourcePageCount: 1, paperTemplate,
      ...(body?.orientation === "landscape" ? { blankOrientation: "landscape" } : {}) };
    try {
      const document = await db.createDocument(record, {courseGuard:course});
      return sendJson(res, 201, { document });
    } catch (error) {
      if (error.code === "NoteRemoved") return sendError(res, 410, error.message);
      if (!requestId || !["DocumentExists", "TransactionCanceledException"].includes(error.code)) throw error;
      const document = await db.getDocumentHeader(user.id, courseId, id);
      if (!document?.blankNote) throw error;
      return sendJson(res, 200, { document, reused: true });
    }
  }

  async function rename(req, res, user, courseId, childId) {
    const body = await readJson(req, 4096);
    const updated = await notes.setTitle(user.id, courseId, childId, body?.title, body?.expected);
    return sendJson(res, 200, { title: updated.title });
  }

  async function changePaper(req, res, user, courseId, childId) {
    const body=await readJson(req,2048);
    const updated=await notes.setPaper(user.id,courseId,childId,body?.paperTemplate,body?.expected);
    return sendJson(res,200,{paperTemplate:updated.paperTemplate});
  }

  async function append(req, res, user, courseId, childId) {
    const body = await readJson(req,4096);
    return sendJson(res,201,{page:await notes.appendPage(user.id,courseId,childId,body.expectedPages)});
  }

  async function save(req, res, user, courseId, childId, page) {
    const body = await readJson(req, 300000);
    return sendJson(res, 200, await notes.save(user.id, courseId, childId, page, body));
  }

  return { handleImport, create, rename, changePaper, append, save };
}

module.exports = { createNoteWrites };
