"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { audience, createAudienceReader } = require("../lib/admin-audience");

test("Beijing signup dates cross UTC boundaries, include empty days and exclude undated records", () => {
  const now = Date.parse("2026-12-31T16:00:01Z");
  const users = ["2026-12-31T15:59:59Z", "2026-12-31T16:00:00Z", "invalid",
    "2026-12-31T16:02:00Z", "2025-05-01T12:00:00Z"].map((createdAt, i) => ({ id: String(i), createdAt }));
  const data = audience(users.concat(users[1]), [], now);
  assert.equal(data.daily.length, 90);
  assert.deepEqual(data.daily.slice(-3), [
    { day: "2026-12-30", count: 0 }, { day: "2026-12-31", count: 1 }, { day: "2027-01-01", count: 1 }
  ]);
  assert.equal(data.total, 5);
  assert.equal(data.undated, 2);
  assert.equal(data.onlineCount, 0);
});

test("online accounts expire at 120 seconds and exclude removed, duplicate and future activity", () => {
  const now = Date.now();
  const users = ["one", "two", "away", "future"].map(id => ({ id, name: id }));
  const activity = [["one", 119999], ["two", 1000], ["two", 5000], ["away", 120000],
    ["deleted", 0], ["future", -1]].map(([userId, age]) => ({ userId, lastSeenAt: new Date(now - age).toISOString() }));
  const data = audience(users, activity, now);
  assert.equal(data.onlineCount, 2);
  assert.deepEqual(data.online, [{ name: "two", at: now - 1000 }, { name: "one", at: now - 119999 }]);
  assert.equal(audience(users, activity.slice(0, 3), now + 120000).onlineCount, 0);
});

test("parallel requests share a snapshot and the next request recovers from a failed read", async () => {
  let calls = 0;
  const read = createAudienceReader({
    async listUsers() { if (++calls === 1) throw new Error("temporary"); return []; },
    async listUserActivity() { return []; }
  });
  await assert.rejects(read(), /temporary/);
  const [one, two] = await Promise.all([read(), read()]);
  assert.equal(one, two);
  assert.equal(calls, 2);
});
