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
