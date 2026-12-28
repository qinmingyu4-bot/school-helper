"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { olderUrl, historyCursor, prependHistory } = require("../public/course-conversations");
const scope = { userId: "one", courseId: "calc", conversationId: "a" };
const row = id => ({ ...scope, id, createdAt: "2026-12-18T04:00:00Z" });
test("paging keeps the live message, attachment, draft reply and selection on overlap", () => {
  const current = [{ ...row("m"), attachments: ["x"] }, { pending: true }];
  const page = { pageBefore: "one", messages: [row("o"), row("o"), row("m")], nextBefore: "two" };
  const merged = prependHistory(current, page, "one", scope);
  assert.deepEqual(merged.messages, [row("o"), ...current]);
  assert.equal(merged.before, "two");
  assert.equal(merged.messages[1], current[0]);
  assert.equal(merged.messages[2], current[1]);
  assert.equal(current.length, 2);
  assert.equal(historyCursor({ messages: [] }), "");
  assert.equal(olderUrl("c 1", "a/b", "x&y"), "/api/courses/c%201/messages?conversationId=a%2Fb&before=x%26y");
});
test("a stale, replayed, invalid or out-of-scope page leaves current history intact", () => {
  const current = [row("m")];
  for (const page of [
    {}, { messages: [] }, { messages: current }, { messages: [{}] },
    { messages: [row("o")], nextBefore: "one" }, { messages: [row("o")], nextBefore: "!" },
    ...Object.keys(scope).map(key => ({ messages: [row("o"), { ...row("x"), [key]: "other" }] }))
  ]) assert.equal(prependHistory(current, { pageBefore: "one", ...page }, "one", scope), null);
  const legacy = { messages: [row("m"), row("newer")] };
  assert.equal(prependHistory(current, legacy, "one", scope), null);
  assert.equal(prependHistory(current, { ...legacy, pageBefore: "other" }, "one", scope), null);
  assert.deepEqual(current, [row("m")]);
});
