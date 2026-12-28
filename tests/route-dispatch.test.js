"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createApiDispatcher, firstMatch, NEXT } = require("../lib/routes/dispatch");

test("dispatch preserves arguments and only passes explicit misses to the next handler", async () => {
  const args = [{}, {}, new URL("https://example.test/api/me"), "GET"];
  const pass = async (...values) => { assert.deepEqual(values, args); return NEXT; };
  const unexpected = () => assert.fail("second response");
  for (const value of [undefined, false, null, 0, { handled: true }]) {
    const handler = firstMatch(pass, firstMatch(async () => value, unexpected));
    assert.equal(await handler(...args), value);
  }
  assert.equal(await firstMatch(pass, pass)(...args), NEXT);
  await assert.rejects(firstMatch(async () => { throw Error("denied"); }, unexpected)(...args), /denied/);
});

test("grade API rejects expired sessions once and only matches its own namespace", async () => {
  const errors = [];
  const { grades } = require("../lib/routes/features").createFeatureRoutes({
    currentUser: async () => null, sendError: (_, code) => { errors.push(code); }
  });
  const request = createApiDispatcher({ grades });
  for (const path of ["/api/grade-planner", "/api/grade-planner/a"]) {
    assert.equal(await request({}, {}, new URL(path, "http://localhost"), "GET"), undefined);
  }
  assert.equal(await request({}, {}, new URL("http://localhost/api/grade-planner-extra"), "GET"), NEXT);
  assert.deepEqual(errors, [401, 401]);
});

test("delegated handlers keep the method and URL and cannot fall through after sending a response", async () => {
  const calls = [];
  const handle = name => (req, res, url, method) => { calls.push([name, url.href, method]); };
  const request = createApiDispatcher({
    creative: handle("creative"), mailbox: handle("mailbox"), community: handle("community"),
    classmates: handle("classmates"), schedule: handle("schedule"), courses: handle("courses")
  });
  for (const [name, path] of [
    ["courses", "courses/math/chat"], ["creative", "creative"], ["mailbox", "mailbox/settings"], ["community", "community"],
    ["classmates", "classmate-requests/abc"], ["schedule", "study/transcribe"]
  ]) {
    const url = new URL("http://localhost/api/" + path + "?q=a");
    await request({}, {}, url, "POST");
    assert.deepEqual(calls.shift(), [name, url.href, "POST"]);
    assert.equal(calls.length, 0);
  }
});

test("only shared API paths may contact two owners, including on a miss", async () => {
  const calls = [];
  let handled = false;
  const route = createApiDispatcher(new Proxy({}, {
    get: (_, key) => () => { calls.push(key); return handled ? undefined : NEXT; }
  }));
  for (const [path, owners] of [
    ["courses/math/chat", ["courses"]], ["me", ["account"]], ["me/ai-usage", ["assistant"]],
    ["admin/release-queue", ["releases", "admin"]], ["admin/team", ["releases", "admin"]],
    ["classmates/id/profile-images/avatar/invalid", ["account", "classmates"]],
    ["classmates/id/messages", ["classmates"]], ["auth/login", ["auth"]], ["push", ["account"]],
    ["study/lecture-caption", ["lectureCaption"]], ["study/transcribe", ["schedule"]],
    ["Note-Imports/00000000-0000-0000-0000-000000000009", ["courses"]],
    ["Note-Imports", []], ["Courses", []], ["note-imports/abc", ["courses"]], ["internal/beta-role", ["betaAuthority"]],
    ["constructor", []], ["__proto__", []], ["creative-extra", []], ["courses-extra/x", []],
    ["unknown", []], ["study/unknown", []]
  ]) {
    const url = new URL("http://localhost/api/" + path + "?ignore=1");
    for (handled of [false, true]) {
      const result = await route({}, {}, url, "POST");
      assert.equal(result, handled && owners.length ? undefined : NEXT, path);
      assert.deepEqual(calls.splice(0), handled ? owners.slice(0, 1) : owners, path);
    }
  }
});
