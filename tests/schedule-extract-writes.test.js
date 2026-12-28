"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createScheduleWrites } = require("../lib/schedule-writes");

for (const state of ["closed", "read failed", "ok"]) {
  test("schedule extraction publishes courses only after review is ready: " + state, async t => {
    const key = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "fixture";
    t.after(() => { if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
    const res = new EventEmitter();
    const events = [];
    const handlers = createScheduleWrites({
      requireUser: async () => ({ id: "u" }),
      readJson: async () => ({ fileName: "class.txt", fileData: "ZmlsZQ==" }),
      sendJson: (_, status) => events.push(status), sendError: (_, status) => events.push(status),
      normalizeUploadBody: body => body, decodeBase64Data: data => Buffer.from(data, "base64"),
      extractUploadedText: async () => "MATH101 assignment",
      simpleAiModel: "fixture", complexAiModel: "fixture",
      callAiWithChatCompletions: async () => JSON.stringify({ items: [
        { kind: "DDL", title: "Assignment", course: "MATH101", startsAt: "2027-04-07T10:00" }
      ] }),
      listUserScheduleItems: async () => {
        events.push("review");
        if (state === "closed") { res.destroyed = true; res.emit("close"); }
        if (state === "read failed") throw Error("busy");
        return [];
      },
      db: { ensureImportedCourses: async (id, courses, term, { signal }) => {
        events.push([id, courses, signal.aborted]);
        return { courses: [], createdCourses: [] };
      } },
      usage: { reached() {}, outcome() {}, failureKind() {} }
    });
    await handlers.extract({ headers: {} }, res);
    assert.deepEqual(events, state === "closed" ? ["review"] :
      state === "read failed" ? ["review", 502] : ["review", ["u", ["MATH101"], false], 200]);
    assert.equal(res.listenerCount("close"), 0);
    assert.equal(res.listenerCount("error"), 0);
  });
}

for (const ext of ["pdf", "txt", "png", "empty"]) {
  test("schedule upload decodes only once and rejects empty bytes before extraction: " + ext, async t => {
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    t.after(() => { if (key !== undefined) process.env.OPENAI_API_KEY = key; });
    const bytes = ext === "png" ? Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=", "base64")
      : Buffer.from(ext === "empty" ? "" : "file");
    const file = { fileName: "plan." + (ext === "empty" ? "txt" : ext), fileData: bytes.toString("base64") || " " };
    const decode = t.mock.fn(data => Buffer.from(data, "base64"));
    const extract = t.mock.fn(async (input, compact, limit, decoded) => (decoded ?? decode(input.fileData)).toString());
    const handlers = createScheduleWrites({
      requireUser: async () => ({ id: "u" }), readJson: async () => file, normalizeUploadBody: body => body,
      sendError: (_, status) => status, decodeBase64Data: decode, cleanAttachmentName: name => name,
      readStudyPdf: async buffer => ({ text: buffer.toString(), dataUrl: file.fileData }), extractUploadedText: extract
    });
    assert.equal(await handlers.extract({}, {}), ext === "empty" ? 400 : 503);
    assert.equal(extract.mock.callCount(), ext === "txt" ? 1 : 0);
    assert.equal(decode.mock.callCount(), 1);
  });
}
