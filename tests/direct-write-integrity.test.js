"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");

const file = { name: "notes.txt", mime: "application/octet-stream", size: 2, kind: "file", base64: "YWE=" };
const payload = { chatId: "chat", senderId: "alice", content: "Lecture", attachments: [file], clientId: "first-request" };
async function fixture(t, backend = "dynamo") {
  const db = new StudyBridgeDatabase(), memory = memoryDynamo();
  db.dynamo = null;
  if (backend === "dynamo") {
    const call = memory.store.call;
    memory.store.call = (target, body) => call(target, target === "Query" ? { ...body, Limit: 100 } : body);
    db.dynamo = memory.store;
  } else {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "sb-direct-integrity-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    db.local.file = path.join(root, "db.json");
  }
  const connection = await db.createClassmate({ id: "chat", userIds: ["alice", "bob"] });
  const remove = () => db.dynamo ? db.dynamo.delete("CLASSMATE#chat", "META")
    : db.local.write(state => { delete state.classmates.chat; });
  const count = type => [...memory.rows.values()].filter(row => row.type.S === type).length;
  return { db, connection, remove, count };
}

for (const backend of ["local", "dynamo"]) {
  test(backend + " retries return the same message and attachments stay bound to their participants", async t => {
    const { db, connection } = await fixture(t, backend);
    const options = { connection };
    const [first, second] = await Promise.all([db.sendDirectMessage(payload, options), db.sendDirectMessage(payload, options)]);
    assert.deepEqual(first, second);
    assert.deepEqual(await db.sendDirectMessage(payload, options), first);
    const changed = { ...payload, attachments: [{ ...file, base64: "YmI=" }] };
    await assert.rejects(db.sendDirectMessage(changed, options), { statusCode: 409 });
    const next = await db.sendDirectMessage({ ...changed, clientId: "next-request" }, options);
    const download = message => db.readDirectMessageAttachment("chat", message, 0, { connection, userId: "bob" });
    assert.equal(await download({ ...first, attachmentRef: next.attachmentRef }), null);
    assert.deepEqual(await download(first), file);
    await assert.rejects(db.readDirectMessageAttachment("chat", first, 0, { connection, userId: "other" }), { statusCode: 404 });
    await assert.rejects(db.sendDirectMessage({ ...payload, senderId: "other" }, options), { statusCode: 404 });
    const read = () => db.markDirectMessagesRead("chat", "bob", [first.id], { connection });
    assert.equal((await Promise.all([read(), read()])).reduce((a, b) => a + b), 1);
    assert.equal((await db.listDirectMessages("chat")).find(row => row.id === next.id).readAt, undefined);
    assert.deepEqual(await db.sendDirectMessage(payload, options), first);
    assert.deepEqual(await download(first), file);
    if (!db.dynamo) {
      const state = await db.local.load();
      assert.equal(Object.keys(state.materials).length, 2);
      assert.ok(Object.values(state.materials).every(row => row.file && !row.value));
    }
  });

  test(backend + " stale message indexes and receipts cannot restore deleted content or files", async t => {
    const { db, connection } = await fixture(t, backend);
    const message = await db.sendDirectMessage(payload, { connection });
    if (db.dynamo) {
      await db.dynamo.delete("DM#chat", "MSG#" + message.createdAt + "#" + message.id);
      await db.dynamo.put("DM#chat", "MSG#foreign", "directMessage", { ...message, chatId: "other" });
    } else await db.local.write(state => { delete state.directMessages[message.id]; });
    assert.deepEqual(await db.listDirectMessages("chat"), []);
    assert.equal(await db.getDirectMessage("chat", message.id), null);
    assert.equal(await db.readDirectMessageAttachment("chat", message, 0, { connection, userId: "bob" }), null);
    await assert.rejects(db.sendDirectMessage(payload, { connection }), { statusCode: 409 });
    assert.deepEqual(await db.listDirectMessages("chat"), []);
  });

  test(backend + " stale classmate access cannot publish, replay, acknowledge or finish a download", async t => {
    const { db, connection, remove } = await fixture(t, backend);
    const first = await db.sendDirectMessage(payload, { connection });
    const read = db.readMaterial.bind(db);
    db.readMaterial = async (...args) => {
      const bytes = await read(...args);
      await remove();
      return bytes;
    };
    await assert.rejects(db.readDirectMessageAttachment("chat", first, 0, { connection, userId: "bob" }), { statusCode: 404 });
    await assert.rejects(db.sendDirectMessage({ ...payload, clientId: "late-send" }, { connection }), { statusCode: 404 });
    await assert.rejects(db.sendDirectMessage(payload, { connection }), { statusCode: 404 });
    await assert.rejects(db.markDirectMessagesRead("chat", "bob", [first.id], { connection }), { statusCode: 404 });
    assert.deepEqual(await db.listDirectMessages("chat"), [first]);
  });
}

test("cloud relation changes during staging reject the entire send without publishing files", async t => {
  const { db, connection, remove, count } = await fixture(t);
  const commit = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async writes => {
    assert.equal(count("material"), 0);
    assert.equal(count("materialPart"), 2);
    await remove();
    return commit(writes);
  };
  await assert.rejects(db.sendDirectMessage({ ...payload, attachments: [file, file] }, { connection }), { statusCode: 404 });
  for (const type of ["directMessage", "directMessageRequest", "directMessageIndex", "material", "materialPart"]) assert.equal(count(type), 0);
});

test("cloud read receipts never recreate a message removed between selection and commit", async t => {
  const { db, connection } = await fixture(t);
  const message = await db.sendDirectMessage(payload, { connection });
  const commit = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async writes => {
    await db.dynamo.delete("DM#chat", "MSG#" + message.createdAt + "#" + message.id);
    return commit(writes);
  };
  assert.equal(await db.markDirectMessagesRead("chat", "bob", [message.id], { connection }), 0);
  assert.deepEqual(await db.listDirectMessages("chat"), []);
});

test("cloud explicit rejection cleans staged parts but unknown receipts keep committed attachments", async t => {
  const { db, connection, count } = await fixture(t);
  const commit = db.dynamo.transactPut.bind(db.dynamo), get = db.dynamo.get.bind(db.dynamo);
  for (const code of ["ValidationException", "AccessDeniedException", "TransactionConflictException"]) {
    db.dynamo.transactPut = async () => { throw Object.assign(Error("Rejected"), { code }); };
    await assert.rejects(db.sendDirectMessage(payload, { connection }), { code });
    assert.equal(count("materialPart"), 0);
    assert.equal(count("material"), 0);
  }
  const options = { connection };
  db.dynamo.transactPut = async writes => {
    await commit(writes);
    throw Object.assign(Error("Lost receipt"), { code: "TimeoutError" });
  };
  const first = await db.sendDirectMessage(payload, options);
  assert.deepEqual(await db.readDirectMessageAttachment("chat", first, 0), file);
  assert.deepEqual(await db.sendDirectMessage(payload, options), first);
  const second = { ...payload, clientId: "lost-read-receipt" };
  let reads = 0;
  db.dynamo.get = async (pk, sk, opts) => {
    if (sk.endsWith(second.clientId) && ++reads === 2) throw Error("Receipt temporarily unavailable");
    return get(pk, sk, opts);
  };
  await assert.rejects(db.sendDirectMessage(second, options), { code: "TimeoutError" });
  db.dynamo.get = get;
  const recovered = await db.sendDirectMessage(second, options);
  assert.deepEqual(await db.sendDirectMessage(second, options), recovered);
  assert.deepEqual(await db.readDirectMessageAttachment("chat", recovered, 0), file);
  assert.equal(count("directMessage"), 2);
  assert.equal(count("material"), 2);
  const legacy = await db.sendDirectMessage({ ...payload, clientId: undefined }, options);
  assert.deepEqual(await db.getDirectMessage("chat", legacy.id), legacy);
  assert.deepEqual(await db.readDirectMessageAttachment("chat", legacy, 0), file);
});
