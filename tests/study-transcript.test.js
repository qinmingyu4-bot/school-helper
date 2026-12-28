"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCourseApi } = require("../lib/course-api");
const { readAll, exportText } = require("../public/study-transcript");

const scope = { userId: "student", courseId: "math", conversationId: "named" };
const message = { ...scope, role: "user", id: "initial", createdAt: "2026-01-01", content: "first" };
function fixture(messages) {
  const db = {
    getConversation: async (u, c, id) => u === scope.userId && c === "math" && ["default","named"].includes(id),
    local: { read: f => f({ messages }) }
  };
  const handler = createCourseApi({
    db, requireUser: async () => ({ id: scope.userId }), getChatCourse: async (u, id) => id === "math" ? { id } : null,
    displayAttachments: async (u, c, rows) => rows.map(row => ({ ...row, hydrated: true })),
    sendJson: (res, status, data) => data, sendError: (res, status) => { throw Error(String(status)); }
  });
  const headers = {};
  const api = path => handler({}, { setHeader: (k,v) => { headers[k] = v; } }, new URL(path, "http://localhost"), "GET");
  return { ...scope, current: () => true, headers, api };
}
const load = (context, callback = () => {}) => readAll(context, new AbortController().signal, callback);

test("named transcript traverses all pages in order, excludes other chats and returns only visible text and file labels", async () => {
  const data = Array.from({ length: 161 }, (_, i) => ({ ...message, id: "m" + i, content: "row " + i }));
  Object.assign(data[0], { content: "secret text", displayText: "数学", attachments: [{ name: "one", dataUrl: "secret bytes" }],
    fileReferences: [{ name: "two", url: "secret URL" }], studyJobId: "secret job" });
  Object.assign(data[1], { displayText: "", content: "secret prompt" });
  const context = fixture([...data, ...["courseId","conversationId","userId"].map(key => ({ ...message, [key]: "other" })),
    { ...message, conversationId: undefined }]);
  const counts = [];
  const rows = await load(context, n => counts.push(n));
  assert.deepEqual(counts, [80,160,161]);
  assert.equal(context.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(rows.map(row => row.id), data.map(row => row.id));
  assert.doesNotMatch(JSON.stringify(rows), /secret|hydrated/);
  const text = exportText("课堂", rows, "我");
  assert.match(text, /^课堂\n\n我 · 2026-01-01\n数学\n\[one\]\n\[two\]/);
  assert.equal(rows[1].text, "");
  assert.match(text, /row 160\n$/);
  const legacy = await context.api("/api/courses/math/messages");
  assert.equal(legacy.messages[0].hydrated, true);
  assert.deepEqual((await load({ ...context, conversationId: "default" })).map(row => row.id), ["initial"]);
  await assert.rejects(load({ ...context, conversationId: "deleted" }), /404/);
  assert.deepEqual(await load(fixture([])), []);
});

test("transcript fails closed on legacy or mixed responses, cursor loops, malformed data and interrupted pages", async () => {
  const context = fixture(Array.from({ length: 161 }, (_, i) => ({ ...message, id: "m" + i })));
  const first = await context.api("/api/courses/math/messages?transcript=1&conversationId=named");
  for (const change of [{ transcript: undefined }, { nextBefore: undefined }, { pageBefore: "bad" },
    { messages: [first.messages[0], first.messages[0]], nextBefore: null },
    { messages: [{ id: 17 }], nextBefore: null }, { nextBefore: "bad cursor" },
    ...Object.keys(scope).map(key => ({ transcript: { ...scope, [key]: "other" } }))]) {
    await assert.rejects(load({ ...context, api: async () => ({ ...first, ...change }) }));
  }
  await assert.rejects(load({ ...context, api: async path => ({ ...await context.api(path), nextBefore: first.nextBefore }) }));
  await assert.rejects(load({ ...context, api: async path => {
    if (path.includes("&before=")) throw Error("interrupted");
    return context.api(path);
  } }), /interrupted/);
});

test("closing or changing selection while a request is pending discards its results", async () => {
  for (const abort of [true, false]) {
    const controller = new AbortController();
    const context = fixture([message]);
    let current = true;
    const rows = await readAll({ ...context, current: () => current, api: async (path, opts) => {
      assert.equal(opts.signal, controller.signal);
      assert.equal(opts.cache, "no-store");
      if (abort) controller.abort(); else current = false;
      return context.api(path);
    } }, controller.signal, () => assert.fail("stale progress"));
    assert.equal(rows, undefined);
  }
});
