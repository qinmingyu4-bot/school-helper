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
