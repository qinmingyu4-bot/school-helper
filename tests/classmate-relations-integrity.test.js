"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { memoryDynamo } = require("./helpers/community-dynamo");

const pairKey = "CLASSMATE_PAIR#" + Buffer.from(JSON.stringify(["alice", "bob"])).toString("base64url");
async function fixture(t, mode = "DynamoDB") {
  const db = Object.create(StudyBridgeDatabase.prototype);
  if (mode === "local") {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-mates-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    db.local = new LocalStore(path.join(dir, "db.json"));
  } else {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, ["Scan", "Query"].includes(op) ? { ...body, Limit: 100 } : body);
  }
  return db;
}

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " concurrent sends and accepts keep one relationship without duplicate writes", async t => {
    const db = await fixture(t, mode);
    let writes = 0;
    const store = db.local || db.dynamo, method = db.local ? "save" : "transactPut";
    const commit = store[method].bind(store);
    store[method] = async (...args) => {
      const result = await commit(...args);
      writes++;
      return result;
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => db.requestClassmate("alice", "bob")));
    assert.equal(results.filter(result => result.created).length, 1);
    assert.equal(writes, 1);
    const id = results[0].request.id;
    await assert.rejects(db.respondClassmateRequest("alice", id, "accept"), { statusCode: 403 });
    await assert.rejects(db.respondClassmateRequest("carol", id, "accept"), { statusCode: 404 });
    assert.equal(writes, 1);
    const accepted = await Promise.all(Array.from({ length: 5 }, () => db.respondClassmateRequest("bob", id, "accept")));
    assert.equal(new Set(accepted.map(result => result.connection.id)).size, 1);
    assert.equal(writes, 2);
    const connected = await db.requestClassmate("bob", "alice");
    assert.equal(connected.connection.id, accepted[0].connection.id);
    assert.equal(writes, 2);
    await assert.rejects(db.respondClassmateRequest("bob", id, "ignore"), { statusCode: 409 });
    assert.equal(writes, 2);
  });

  test(mode + " replay of an old ignored request never responds to its replacement", async t => {
    const db = await fixture(t, mode);
    const old = (await db.requestClassmate("alice", "bob")).request;
    const ignored = await db.respondClassmateRequest("bob", old.id, "ignore");
    const fresh = (await db.requestClassmate("alice", "bob")).request;
    assert.notEqual(fresh.id, old.id);
    assert.deepEqual(await db.respondClassmateRequest("bob", old.id, "ignore"), ignored);
    await assert.rejects(db.respondClassmateRequest("bob", old.id, "accept"), { statusCode: 409 });
    assert.equal((await db.getClassmateRequest("bob", fresh.id)).status, "pending");
    assert.deepEqual(await db.listClassmates("bob"), []);
    const connected = await db.requestClassmate("bob", "alice");
    assert.equal(connected.status, "connected");
    assert.equal(connected.request.id, fresh.id);
  });

  test(mode + " losing an acceptance response cannot create another relationship on retry", async t => {
    const db = await fixture(t, mode);
    const request = (await db.requestClassmate("alice", "bob")).request;
    const store = db.local || db.dynamo, method = db.local ? "write" : "transactPut";
    const commit = store[method].bind(store);
    store[method] = async (...args) => {
      store[method] = commit;
      await commit(...args);
      throw new Error("lost reply");
    };
    const accept = () => db.respondClassmateRequest("bob", request.id, "accept");
    await assert.rejects(accept(), /lost reply/);
    if (db.local) db.local = new LocalStore(db.local.file);
    const result = await accept();
    assert.deepEqual(await db.listClassmates("alice"), [result.connection]);
    assert.deepEqual(await db.listClassmates("bob"), [result.connection]);
  });

  test(mode + " malformed participant lists and mismatched record IDs cannot grant relationship access", async t => {
    const db = await fixture(t, mode);
    for (const row of [{ id: "bad", userIds: "alicebob" }, { id: "other", userIds: ["alice", "bob"] },
      { id: "bad", userIds: ["alice", "bob", "carol"] }, { id: "bad", userIds: ["alice", "alice"] }]) {
      if (db.dynamo) await db.dynamo.put("CLASSMATE#bad", "META", "classmate", row);
      else await db.local.write(state => { state.classmates.bad = row; });
      assert.equal(await db.getClassmate("alice", "bad"), null);
    }
    assert.deepEqual(await db.listClassmates("alice"), []);
  });
}

test("DynamoDB a second acceptance between pair and request reads returns the first relationship", async t => {
  const db = await fixture(t);
  const { request } = await db.requestClassmate("alice", "bob");
  const read = db.dynamo.get.bind(db.dynamo);
  let winner;
  db.dynamo.get = async (pk, ...args) => {
    const row = await read(pk, ...args);
    if (pk === pairKey) {
      db.dynamo.get = read;
      winner = await db.respondClassmateRequest("bob", request.id, "accept");
    }
    return row;
  };
  const retry = await db.respondClassmateRequest("bob", request.id, "accept");
  assert.deepEqual(retry, winner);
  assert.deepEqual(await db.listClassmates("alice"), [winner.connection]);
});

test("DynamoDB mismatched pair links cannot expose a peer or accept another person's request", async t => {
  const db = await fixture(t);
  const { request } = await db.requestClassmate("alice", "bob");
  const bound = await db.dynamo.get(pairKey, "META");
  const unrelated = await db.createClassmate({ id: "other", userIds: ["carol", "dave"] });
  const foreign = await db.createClassmateRequest({ id: "foreign", fromUserId: "carol", toUserId: "alice" });
  for (const patch of [{ connectionId: unrelated.id }, { requestId: foreign.id }, { requestId: "missing" },
    { connectionId: "missing" }, { userIds: ["alice", "dave"] }]) {
    const damaged = { ...bound, ...patch };
    await db.dynamo.put(pairKey, "META", "classmatePair", damaged);
    await assert.rejects(db.requestClassmate("alice", "bob"), { statusCode: 409 });
    await assert.rejects(db.respondClassmateRequest("bob", request.id, "accept"), { statusCode: 409 });
    assert.deepEqual(await db.dynamo.get(pairKey, "META"), damaged);
  }
  assert.deepEqual(await db.getClassmateRequest("alice", foreign.id), foreign);
  assert.deepEqual(await db.getClassmateRequest("bob", request.id), request);
  assert.deepEqual(await db.listClassmates("alice"), []);
  assert.deepEqual(await db.listClassmates("carol"), [unrelated]);
});

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " a mismatched relation ID cannot return another pair's existing conversation", async t => {
    const db = await fixture(t, mode);
    const other = await db.createClassmate({ id: "other", userIds: ["carol", "dave"] });
    const mismatched = { id: other.id, userIds: ["alice", "bob"] };
    if (db.dynamo) await db.dynamo.put("CLASSMATE#bad", "META", "classmate", mismatched);
    else await db.local.write(state => { state.classmates.bad = mismatched; });
    assert.deepEqual(await db.listClassmates("alice"), []);
    assert.deepEqual(await db.listClassmates("carol"), [other]);
    assert.equal(await db.getClassmate("alice", "bad"), null);
    await assert.rejects(db.requestClassmate("alice", "bob"), { statusCode: 409 });
    assert.deepEqual(await db.getClassmate("dave", other.id), other);
  });
}

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " deleted and malformed relationships cannot mark a user's inbox unread", async t => {
    const db = await fixture(t, mode);
    await db.createDirectMessage({ id: "message", chatId: "ab", senderId: "bob", content: "unread" });
    const base = { id: "ab", userIds: ["alice", "bob"] };
    const replace = row => db.dynamo ? db.dynamo.put("CLASSMATE#ab", "META", "classmate", row)
      : db.local.write(state => { state.classmates.ab = row; });
    for (const row of [{ ...base, deletedAt: "2026-01-01" }, ...["", "  ", null, {}, "alice"].map(id => ({ ...base, userIds: ["alice", id] }))]) {
      await replace(row);
      assert.equal(await db.hasUnreadDirectMessages("alice"), false);
      assert.deepEqual(await db.listClassmates("alice"), []);
      assert.equal(await db.getClassmate("alice", "ab"), null);
      assert.equal(await db.findClassmateByUsers("alice", "bob"), null);
    }
    await replace(base);
    assert.equal(await db.hasUnreadDirectMessages("alice"), true);
    assert.deepEqual(await db.getClassmate("alice", "ab"), base);
  });

  test(mode + " invalid or deleted requests cannot be listed, opened, accepted or ignored", async t => {
    const db = await fixture(t, mode);
    const base = { id: "r", fromUserId: "alice", toUserId: "bob", status: "pending" };
    for (const row of [{ ...base, deletedAt: "2026-01-01" }, { ...base, id: "other" }, { ...base, fromUserId: "bob" }, { ...base, fromUserId: "" }]) {
      if (db.dynamo) await db.dynamo.put("CLASSMATE_REQUEST#r", "META", "classmateRequest", row);
      else await db.local.write(state => { state.classmateRequests.r = row; });
      assert.deepEqual(await db.listClassmateRequests("bob"), []);
      assert.equal(await db.getClassmateRequest("bob", "r"), null);
      assert.equal(await db.findClassmateRequestByUsers("alice", "bob"), null);
      for (const action of ["accept", "ignore"]) await assert.rejects(db.respondClassmateRequest("bob", "r", action), { statusCode: 404 });
    }
    assert.deepEqual(await db.listClassmates("bob"), []);
  });
}
