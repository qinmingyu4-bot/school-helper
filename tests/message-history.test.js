"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { StudyBridgeDatabase } = require("../lib/database");
const { messagePage } = require("../lib/message-history");

function fixture(cloud) {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const { store, calls } = memoryDynamo();
  let messages = {};
  if (cloud) db.dynamo = store;
  else db.local = { read: fn => fn({ messages }) };
  const add = async row => {
    if (cloud) await store.put("USER#" + row.userId, "COURSE#" + row.courseId + "#MSG#" + row.createdAt + "#" + row.id, "message", row);
    else messages = { ...messages, [row.id]: row };
  };
  return { db, add, calls };
}

const at = "2026-01-01T12:00:00.000Z";
const item = id => ({ userId: "u", courseId: "c", id, createdAt: at, role: "user", content: "same" });
for (const cloud of [false, true]) {
  test((cloud ? "Dynamo" : "JSON") + " paginates tied messages without losing a row across scopes or concurrent arrivals", async () => {
    const { db, add, calls } = fixture(cloud);
    const ids = [];
    for (let i = 160; i >= 0; i--) {
      const id = "m" + String(i).padStart(3, "0");
      ids.push(id);
      await add({ ...item(id), ...(i % 2 ? { conversationId: "default" } : {}) });
      await add({ ...item(id + "s"), conversationId: "side" });
    }
    for (let i = 0; i < 105; i++) await add({ ...item("y" + i), conversationId: "another" });
    await add({ ...item("x"), userId: "other" });
    await add({ ...item("z"), courseId: "other" });
    const order = cloud ? ids.slice().sort() : ids;
    const read = before => messagePage(db, "u", "c", "default", before);
    const first = await read();
    assert.deepEqual(first.messages.map(row => row.id), order.slice(-80));
    if (cloud) assert.ok(calls.filter(c => c.target === "Query").length < 6);
    else assert.deepEqual(await db.listMessages("u", "c", 80, "default"), first.messages);
    await add({ ...item("late"), createdAt: "2026-01-02T12:00:00.000Z" });
    assert.equal((await read()).messages.at(-1).id, "late");
    const second = await read(first.nextBefore);
    const third = await read(second.nextBefore);
    assert.equal(second.messages.length, 80);
    assert.equal(third.messages.length, 1);
    assert.equal(third.nextBefore, null);
    assert.deepEqual([...third.messages, ...second.messages, ...first.messages].map(r => r.id), order);
    assert.deepEqual(await read(first.nextBefore), second);
    for (const scope of [["other", "c", "default"], ["u", "other", "default"], ["u", "c", "side"]]) {
      await assert.rejects(messagePage(db, ...scope, first.nextBefore), { statusCode: 409 });
    }
    for (const bad of ["", "not.valid", "x".repeat(1025), "e30"]) await assert.rejects(read(bad), { statusCode: 400 });
    if (!cloud) assert.equal((await db.listMessages("u", "c", Infinity, "default")).length, 162);
  });

  test((cloud ? "Dynamo" : "JSON") + " no phantom page at exactly 80 messages", async () => {
    const { db, add } = fixture(cloud);
    for (let i = 0; i < 80; i++) await add(item("id" + i));
    const page = await messagePage(db, "u", "c", "default");
    assert.equal(page.nextBefore, null);
    assert.equal(page.messages.length, 80);
    assert.deepEqual(await messagePage(db, "u", "c", "missing"), { messages: [], nextBefore: null });
  });
}

test("legacy uploads are selected before reading file bodies, including identical ID suffixes", async t => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const records = Array.from({ length: 161 }, (_, i) => ({
    userId: "u", courseId: "c", id: "CHAT#earlier#m" + i, file: { version: 1 }
  }));
  const files = require("../lib/material-files");
  let reads = 0;
  t.mock.method(files, "read", async () => { reads++; return [{ name: "fixture" }]; });
  db.local = { read: work => work({ materials: records }) };
  assert.equal((await db.listChatAttachmentGroups("u", "c")).length, 161);
  assert.equal(reads, 161);
  reads = 0;
  const ids = new Set(records.slice(-80).map(row => row.id.split("#").at(-1)));
  assert.equal((await db.readChatAttachmentGroups("u", "c", ids)).length, 80);
  assert.equal(reads, 80);
  const { store, calls } = memoryDynamo();
  db.dynamo = store;
  for (const row of records) await store.put("MATERIAL#u#c", row.id + "#META", "meta", {});
  const selected = [];
  db.readMaterial = async (user, course, id) => { selected.push(id); return []; };
  await db.readChatAttachmentGroups("u", "c", new Set(["m1", "m160"]));
  assert.deepEqual(selected, ["CHAT#earlier#m1", "CHAT#earlier#m160"]);
  const pages = calls.filter(c => c.target === "Query");
  assert.equal(pages.length, 2);
  assert.ok(pages.every(c => c.body.ProjectionExpression === "pk, sk"));
});
