"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dispatch, NEXT } = require("../lib/routes/dispatch");

test("dispatch preserves arguments and only passes explicit misses to the next handler", async () => {
  const args = [{}, {}, new URL("https://example.test/api/me"), "GET"];
  const pass = async (...values) => { assert.deepEqual(values, args); return NEXT; };
  const unexpected = () => assert.fail("second response");
  for (const value of [undefined, false, null, 0, { handled: true }]) {
    const handler = dispatch([pass, async () => value, unexpected]);
    assert.equal(await handler(...args), value);
  }
  assert.equal(await dispatch([pass, pass])(...args), NEXT);
  await assert.rejects(dispatch([async () => { throw Error("denied"); }, unexpected])(...args), /denied/);
});

test("grade API rejects expired sessions once and only matches its own namespace", async () => {
  const errors = [];
  const { grades } = require("../lib/routes/features").createFeatureRoutes({
    currentUser: async () => null, sendError: (_, code) => { errors.push(code); }
  });
  const request = dispatch([grades, () => "miss"]);
  for (const path of ["/api/grade-planner", "/api/grade-planner/a"]) {
    assert.equal(await request({}, {}, new URL(path, "http://localhost"), "GET"), undefined);
  }
  assert.equal(await request({}, {}, new URL("http://localhost/api/grade-planner-extra"), "GET"), "miss");
  assert.deepEqual(errors, [401, 401]);
});

test("delegated handlers keep the method and URL and cannot fall through after sending a response", async () => {
  const calls = [];
  const handle = name => (req, res, url, method) => { calls.push([name, url.href, method]); };
  const routes = require("../lib/routes/features").createFeatureRoutes({
    handleCreative: handle("creative"), handleMailbox: handle("mailbox"), handleCommunity: handle("community"),
    handleClassmates: handle("classmates"), handleSchedule: handle("schedule")
  });
  const request = dispatch([routes.creative, routes.communication, routes.classroom, () => assert.fail("second response")]);
  for (const [name, path] of [
    ["creative", "creative"], ["mailbox", "mailbox/settings"], ["community", "community"],
    ["classmates", "classmate-requests/abc"], ["schedule", "study/transcribe"]
  ]) {
    const url = new URL("http://localhost/api/" + path + "?q=a");
    await request({}, {}, url, "POST");
    assert.deepEqual(calls.shift(), [name, url.href, "POST"]);
    assert.equal(calls.length, 0);
  }
});
