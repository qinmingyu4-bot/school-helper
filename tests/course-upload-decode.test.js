"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCourseWrites } = require("../lib/course-writes");

for (const kind of ["PDF", "routed PDF", "Word", "Text", "Image"]) {
  test("course upload decodes once for validation and extraction of " + kind, async t => {
    const user = { id:"alice" }, course = { id:"math", name:"MATH101" };
    const pdf = kind.endsWith("PDF");
    const bytes = Buffer.from(pdf ? "%PDF-1.7" : "content");
    const body = { fileData:bytes.toString("base64"), fileName:pdf ? "MATH101.pdf" : "file", courseId:"math", text:"content" };
    const decode = t.mock.fn(data => Buffer.from(data, "base64"));
    const readPdf = t.mock.fn(async buffer => ({ text:"content", size:buffer.length }));
    const writes = createCourseWrites({
      db:{ listCourses:async () => [course], createDocument:async data => data },
      usage:{reached() {}}, defer() {}, storageQuota:{withUpload:(_user, _bytes, save) => save()},
      requireUser:async () => user, readJson:async () => body, normalizeUploadBody:value => value,
      uploadedDocumentType:() => pdf ? "PDF" : kind, hasUploadedFile:() => true,
      cleanAttachmentName:name => name, officeKind:() => kind === "Word" ? "docx" : "",
      extractOfficeText:buffer => buffer.toString(), compactDocumentText:value => value,
      extractUploadedText:async (data, compact, limit, buffer) => (buffer || decode(data.fileData)).toString(),
      decodeBase64Data:decode, readStudyPdf:readPdf,
      sendJson:(_res, status, data) => ({ status, data }),
      sendError:(_res, status, message) => assert.fail(status + " " + message)
    });
    const routed = kind === "routed PDF" ? await writes.routePdf({}, {}) : null;
    const result = await writes.upload({}, {}, user, course.id, course, routed);
    assert.equal(result.status, 201);
    assert.equal(result.data.document.text, "content");
    assert.equal(readPdf.mock.callCount(), pdf ? 1 : 0);
    assert.equal(decode.mock.callCount(), 1);
  });
}
