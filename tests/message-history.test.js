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

test("the AI context still bulk-reads the full conversation without a query per attachment", async () => {
  const { db, add, calls } = fixture(true);
  for (let i = 0; i < 41; i++) {
    const id = "CHAT#legacy#m" + i;
    await add({ ...item("m" + i), conversationId: i === 40 ? "other" : "default" });
    await db.dynamo.put("MATERIAL#u#c", id + "#META", "meta", { id, sk: id + "#META", revision: "r1", count: 1 });
    await db.dynamo.put("MATERIAL#u#c", id + "#PART#r1#0", "part", { sk: id + "#PART#r1#0", index: 0, text: JSON.stringify([{ name: "m" + i }]) });
  }
  // This community fake requires an explicit page size even on bulk queries.
  const call = db.dynamo.call;
  db.dynamo.call = (target, body) => call(target, target === "Query" ? { Limit: 100, ...body } : body);
  const start = calls.length;
  const groups = await db.listChatAttachmentGroups("u", "c", "default");
  assert.equal(groups.length, 40);
  assert.ok(groups.every(g => g.id === "CHAT#legacy#" + g.attachments[0].name && !g.id.endsWith("#m40")));
  assert.deepEqual(calls.slice(start).map(call => call.target), ["Query", "Query"]);
});

test("one study history read keeps older attachments and excludes side chats", async () => {
  const reads = [];
  const { studyHistory } = require("../lib/study-sources").createStudySources(dbForStudy());
  function dbForStudy() {
    const db = Object.create(StudyBridgeDatabase.prototype);
    const messages = Object.fromEntries(Array.from({length: 92}, (_, i) =>
      ["m"+i, {...item("m"+i), conversationId: i === 91 ? "side" : "default"}]));
    const materials = [0,91].map(i => ({userId:"u",courseId:"c",id:"CHAT#old#m"+i,value:[{name:"old"+i}]}));
    db.local = {read(fn) { reads.push("read"); return fn({messages,materials}); }};
    return db;
  }
  const { history, groups } = await studyHistory("u", "c", "default", [], []);
  assert.equal(reads.length, 2); // history plus files
  assert.equal(history.length, 80);
  assert.equal(history[0].id, "m11");
  assert.deepEqual(groups.map(g => g.id), ["CHAT#old#m0"]);
  const direct = await studyHistory("u", "c", "default", [{name:"selected"}], [{name:"new"}]);
  assert.deepEqual(direct.groups[0].attachments.map(a => a.name), ["selected","new"]);
  assert.equal(reads.length, 3);
});

test("legacy file lookups use a single scoped message read and retain content-only material", async () => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const messages = { a:{...item("a"),attachments:[{}]}, b:item("b"), c:{...item("c"),conversationId:"side"} };
  const materials = ["a","b","c"].map(id => ({userId:"u",courseId:"c",id:"CHAT#old#"+id,value:[{name:id}]}));
  let scans = 0;
  db.local = {read: fn => fn({get messages() { scans++; return messages; }, materials})};
  db.readMaterial = async () => null;
  db.writeMaterial = async () => {};
  assert.deepEqual((await db.listChatAttachments("u","c","default")).map(a=>a.name), ["a","b"]);
  assert.equal(scans, 1);
  assert.deepEqual((await db.listChatAttachmentSources("u","c","default")).map(a=>a.id), ["CHAT#old#a","CHAT#old#b"]);
  assert.equal(scans, 2);
});

test("study question receipts use the exact job key and reject misplaced records", async () => {
  const job = {id:"task", userId:"u", courseId:"c", conversationId:"default", createdAt:at, messageId:"q"};
  const message = {...item("q"),studyJobId:job.id};
  for (const cloud of [true,false]) {
    const db = Object.create(StudyBridgeDatabase.prototype);
    let row = message, reads = 0;
    if (cloud) db.dynamo = {get: async (...args) => {
      assert.deepEqual(args,["USER#u","COURSE#c#MSG#"+at+"#q",{consistent:true}]);
      reads++;
      return row;
    }};
    else db.local = {read: fn => { reads++; return fn({messages:{q:row}}); }};
    const get = (j=job) => db.getStudyQuestion("u","c","default",j);
    assert.equal(await get(),message);
    assert.equal(await get({...job,userId:"other"}),undefined);
    assert.equal(reads,1);
    for (const key of ["userId","courseId","id","studyJobId","createdAt","role","conversationId"]) {
      row = {...message,[key]:"other"};
      assert.equal(await get(),undefined,key);
    }
  }
});

test("Dynamo history drops conflicting owners and course IDs even under the requested key", async () => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  db.dynamo = {query:async()=>[item("ok"), {...item("b"),userId:"bob"}, {...item("c"),courseId:"other"}]};
  assert.deepEqual(await db.listMessages("u","c",1,"default"), [item("ok")]);
});

test("bulk reads separate old and current revisions and reject missing chunks", async () => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const id = "CHAT#old#m0";
  const rows = [{sk:id+"#META", id, revision:"2", count:2},
    {sk:id+"#PART#20#0",index:0,text:"old"},
    {sk:id+"#PART#2#1",index:1,text:'"ok"]'}, {sk:id+"#PART#2#0",index:0,text:'['}];
  db.dynamo = {query:async()=>rows};
  const read = () => db.readChatAttachmentGroups("u","c",new Set(["m0"]));
  assert.deepEqual(await read(), [{id,attachments:["ok"]}]);
  rows.pop();
  await assert.rejects(read,/incomplete/);
});
