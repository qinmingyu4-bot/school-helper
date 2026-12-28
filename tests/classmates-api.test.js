"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { StudyBridgeDatabase } = require("../lib/database");
const { createClassmatesApi } = require("../lib/classmates-api");

test("workspace directory reads 40 contacts and pending peers together without directory-wide discovery", async t => {
  const viewer = { id: "me", profile: { school: "Campus" } };
  const users = { me: viewer }, classmates = {};
  const add = id => { users[id] = { id, name: id, email: id + "@example.test", profile: { school: "Campus" } }; };
  for (let i = 0; i < 40; i++) {
    add("u" + i);
    classmates["c" + i] = { id: "c" + i, userIds: ["u" + i, "me"] };
  }
  for (const id of ["incoming", "outgoing", "unrelated"]) add(id);
  const state = {
    users, classmates,
    classmateRequests: {
      received: { id: "received", fromUserId: "incoming", toUserId: "me" },
      sent: { id: "sent", fromUserId: "me", toUserId: "outgoing" },
      old: { id: "old", fromUserId: "unrelated", toUserId: "me", status: "ignored" }
    },
    directMessages: { m: { chatId: "c8", senderId: "u8", content: "Hi", createdAt: "2026-01-01" } }
  };
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = { read: async fn => fn(state) };
  const reads = t.mock.method(db.local, "read");
  const scans = t.mock.method(db, "listUsers");
  const singles = t.mock.method(db, "getUser");
  const route = createClassmatesApi({ db, requireUser: async () => viewer,
    sendJson: (_, code, data) => { assert.equal(code, 200); return data; } });
  const get = suffix => route({}, {}, new URL("http://localhost/api/classmates" + suffix), "GET");
  const workspace = await get("?view=workspace");
  assert.equal(scans.mock.callCount(), 0);
  assert.equal(singles.mock.callCount(), 0);
  assert.equal(reads.mock.callCount(), 4); // connections, requests, peers, summaries
  assert.equal(workspace.classmates.length, 40);
  assert.equal(workspace.classmates[0].unreadCount, 1);
  assert.equal(workspace.classmates[0].peer.id, "u8");
  assert.deepEqual(workspace.requests.incoming.map(x => x.from.id), ["incoming"]);
  assert.deepEqual(workspace.requests.outgoing.map(x => x.to.id), ["outgoing"]);
  assert.doesNotMatch(JSON.stringify(workspace), /unrelated|candidates/);
  const { candidates, ...legacy } = await get("");
  assert.deepEqual(workspace, legacy);
  assert.equal(scans.mock.callCount(), 1);
  assert.deepEqual(candidates.map(x => x.id), ["unrelated"]);
});

test("remote profile lookups are scoped to unique peers, with no fallback scan for a missing user", async () => {
  const db = new StudyBridgeDatabase();
  const lookedUp = [];
  db.dynamo = { get: async (key, sort) => {
    assert.equal(sort, "PROFILE");
    lookedUp.push(key);
    return key === "USER#peer" ? { id: "peer" } : null;
  } };
  const peers = await db.classmatePeers(new Set(["peer", "missing", "peer"]));
  assert.deepEqual(lookedUp, ["USER#peer", "USER#missing"]);
  assert.deepEqual([...peers], [["peer", { id: "peer" }]]);
});
