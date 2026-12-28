"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { createClassmateWrites } = require("../lib/classmate-writes");
const { memoryDynamo } = require("./helpers/community-dynamo");

for (const storage of ["local","cloud"]) {
  test(storage + " retries preserve sync events with the original ID and write a single message", async t => {
    const db = new StudyBridgeDatabase(), notices = [];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "classmate-events-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    db.local.file = path.join(dir, "db.json");
    db.dynamo = storage === "cloud" ? memoryDynamo().store : null;
    if (db.dynamo) {
      const call = db.dynamo.call;
      db.dynamo.call = (op, body) => call(op, ["Query", "Scan"].includes(op) ? { Limit: 100, ...body } : body);
    }
    db.findUserByEmail = async () => ({ id: "bob" });
    const routes = createClassmateWrites({
      db, normalizeSbId: () => "", normalizeEmail: value => value, requireUser: async request => ({ id: request.id }),
      publicClassmate: async connection => ({ id: connection.id }), readJson: async request => request.body,
      sendJson: (res, status, value) => ({ status, ...value }), sendError: (res, status) => ({ status }),
      notifyClassmates: (...args) => notices.push(args)
    });
    const request = () => routes.request({ id: "alice", body: { email: "b@example.test" } }, {});
    const invite = await request();
    assert.equal((await request()).request.id, invite.request.id);
    assert.equal(notices.length, 2);
    const respond = () => routes.respond({ id: "bob", body: { action: "accept" } }, {}, ["", invite.request.id]);
    const accepted = await respond();
    const chat = accepted.classmate.id;
    assert.equal((await respond()).classmate.id, chat);
    assert.equal((await request()).classmate.id, chat);
    assert.equal(notices.length, 5);
    const send = (id, content) => routes.send({ id, body: { clientId: "msg-123456", content } }, {}, ["", chat]);
    const [first, second] = await Promise.all([send("alice", "hi"), send("alice", "hi")]);
    assert.deepEqual(first.message, second.message);
    assert.equal(first.status, 201);
    assert.equal(notices.length, 7);
    for (const [users, id, message] of notices.slice(5)) {
      assert.deepEqual([...users].sort(), ["alice", "bob"]);
      assert.equal(id, chat);
      assert.equal(message.id, first.message.id);
      assert.equal(message.senderId, "alice");
      assert.equal(message.content, "hi");
    }
    await assert.rejects(send("alice","changed"), { statusCode: 409 });
    assert.equal((await send("stranger", "hi")).status, 404);
    assert.equal(notices.length, 7);
    const read = () => routes.markRead({ id: "bob", body: { messageIds: [first.message.id] } }, {}, ["", chat]);
    assert.equal((await read()).markedCount, 1);
    assert.equal((await read()).markedCount, 0);
    assert.equal(notices.length, 8);
    assert.equal((await db.listDirectMessages(chat, Infinity)).length, 1);
  });
}
