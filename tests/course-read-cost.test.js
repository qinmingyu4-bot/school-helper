"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");

const userId = "alice";
const deadline = title => JSON.stringify({ title, startsAt: "2099-01-02T11:00", timeZone: "UTC" });

async function fixture() {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const { store, calls } = memoryDynamo();
  db.dynamo = store;
  const material = [];
  db.readMaterial = async (owner, courseId, key) => {
    assert.equal(owner, userId);
    material.push([courseId, key]);
    return { text: deadline(courseId) };
  };
  const put = (key, row) => store.put("USER#alice", "COURSE#" + key, row.kind || "course", row);
  for (let i = 0; i < 12; ++i) {
    const id = "c" + String(i).padStart(2, "0");
    const child = { userId, courseId: id };
    await put(id, { id, userId, ...(i === 0 && { archivedAt: "2026" }), ...(i === 1 && { sampleDocumentIds: ["d"] }) });
    await put(id + "#DOC#d", { ...child, id: "d", kind: "document", materialStored: true, type: "Schedule" });
    await put(id + "#DOC#f", { ...child, id: "f", kind: "document", materialStored: true, type: "PDF" });
    await put(id + "#MSG#legacy", { ...child, kind: "message", id: "legacy" });
  }
  const msg = { kind: "message", userId, courseId: "general", id: "g" };
  await put("general#MSG#g", msg);
  await put("missing#MSG#g", { ...msg, courseId: "missing" });
  await put("c01#MSG#bad", { ...msg, courseId: "c00" });
  await put("c00#MSG#other", { ...msg, userId: "bob", courseId: "c00" });
  await put("c00#DOC#wrong", { kind: "document", id: "hidden", courseId: "c00", userId, type: "Schedule", materialStored: true });
  await put("foreign", { id: "foreign", userId: "bob" });
  await put("foreign#MSG#g", { ...msg, courseId: "foreign" });
  await put("old", { id: "old" });
  await put("old#MSG#g", { ...msg, courseId: "old" });
  const call = store.call;
  store.call = (op, body) => call(op, { ...body, Limit: 7 });
  calls.length = 0;
  function check(label, expectedMaterial) {
    assert.ok(calls.every(({ target, body }) => target === "Query" && body.ConsistentRead &&
      body.ExpressionAttributeValues[":pk"].S === "USER#alice"));
    const passes = calls.filter(({ body }) => !body.ExclusiveStartKey).length;
    console.log(label, { passes, pages: calls.length, material: material.length });
    assert.equal(passes, 1);
    assert.equal(calls.length, 9);
    assert.equal(material.length, expectedMaterial);
  }
  return { db, put, material, check, calls };
}

test("admin stats count owned and general history across pages without loading file bodies", async () => {
  const { db, check, put } = await fixture();
  assert.deepEqual(await db.getUserStats(userId), { courses: 13, documents: 24, messages: 14 });
  check("stats", 0);
  await put("old#MSG#new", { kind: "message", userId, courseId: "old", id: "new" });
  assert.equal((await db.getUserStats(userId)).messages, 15);
});

test("calendar keeps archived deadlines, skips samples and hydrates only matching schedules", async () => {
  const { db, check, material } = await fixture();
  const { items, courses } = await db.readSchedule(userId);
  assert.equal(courses.length, 11);
  assert.deepEqual(items.map(row => row.title), ["c00","c02","c03","c04","c05","c06","c07","c08","c09","c10","c11"]);
  assert.deepEqual(material, items.map(row => [row.courseId, "DOC#d"]));
  check("calendar", 11);
});

test("context keeps sample deadlines and fails closed on an interrupted page", async () => {
  const { db, check, calls } = await fixture();
  const rows = await db.listScheduleContext(userId);
  assert.equal(rows.length, 12);
  assert.equal(rows[1].courseId, "c01");
  check("context", 12);
  const call = db.dynamo.call;
  db.dynamo.call = (op, body) => body.ExclusiveStartKey ? Promise.reject(new Error("page lost")) : call(op, body);
  await assert.rejects(db.readSchedule(userId), /page lost/);
  await assert.rejects(db.getUserStats(userId), /page lost/);
  assert.equal(calls.length, 11);
});

test("local schedule reads courses and documents from the same snapshot in original order", async () => {
  const db = Object.create(StudyBridgeDatabase.prototype);
  const state = { courses: {}, documents: {} };
  for (const [id, updatedAt] of [["a","1"],["b","2"]]) {
    state.courses[id] = { id, updatedAt, userId };
    for (const createdAt of ["1","2"]) {
      const key = id + createdAt;
      state.documents[key] = { id: key, userId, courseId: id, createdAt, type: "Schedule", text: deadline(key) };
    }
  }
  state.documents.invalid = { ...state.documents.a1 };
  state.documents.hidden = { ...state.documents.a1, id: "hidden", userId: "bob" };
  let reads = 0;
  db.local = { read: fn => { reads++; return fn(state); } };
  const expected = ["b2", "b1", "a2", "a1"];
  assert.deepEqual((await db.readSchedule(userId)).items.map(row => row.title), expected);
  assert.deepEqual((await db.listScheduleContext(userId)).map(row => row.title), expected);
  console.log("local calendar + context", { reads });
  assert.equal(reads, 2);
});

test("calendar route gates the read, propagates failed hydration and reloads after edits", async () => {
  const { createScheduleApi } = require("../lib/schedule-api");
  const { db, calls, put } = await fixture();
  let authenticated = false;
  const serve = createScheduleApi({ db, requireUser: async () => authenticated && { id: userId },
    sendJson: (_, status, data) => { assert.equal(status, 200); return data; } });
  const get = () => serve({}, {}, { pathname: "/api/schedule/items" }, "GET");
  await get();
  assert.equal(calls.length, 0);
  authenticated = true;
  const read = db.readMaterial;
  db.readMaterial = async () => { throw new Error("missing external material"); };
  await assert.rejects(get(), /missing external material/);
  db.readMaterial = read;
  assert.equal((await get()).items[0].title, "c00");
  await put("c00#DOC#d", { kind: "document", id: "d", userId, courseId: "c00", type: "Schedule", text: deadline("updated") });
  assert.equal((await get()).items[0].title, "updated");
});

test("cloud document reads bound fan-out without dropping, reordering or sharing material", async () => {
  const { db, put } = await fixture();
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const ids = Array.from({ length: 50 }, (_, i) => "x" + String(i).padStart(2, "0"));
  for (const id of ids) {
    await put("c00#DOC#" + id, { id, userId, courseId: "c00", kind: "document", materialStored: true, type: "Schedule" });
  }
  let live = 0, peak = 0, revision = 0;
  db.readMaterial = async (owner, course, key) => {
    assert.equal(owner, userId);
    peak = Math.max(peak, ++live);
    await turn();
    if (key === "DOC#d") await turn();
    live--;
    return { text: deadline([revision, course, key].join("/")) };
  };
  const { courses, documents } = await db.readScheduleSources(userId);
  assert.equal(documents.length, 62);
  assert.deepEqual(documents.slice(0, 51).map(doc => doc.id), ["d", ...ids]);
  assert.ok(peak > 1 && peak <= 16, String(peak));
  peak = 0;
  revision++;
  const fresh = await db.listScheduleDocuments(userId, courses);
  assert.deepEqual(fresh.map(doc => JSON.parse(doc.text).title), documents.map(doc => "1/" + doc.courseId + "/DOC#" + doc.id));
  assert.ok(peak > 1 && peak <= 16, String(peak));
  peak = 0;
  const full = await db.listDocuments(userId, "c00");
  assert.deepEqual(full.map(doc => doc.id), ["d", "f", ...ids]);
  assert.ok(peak > 1 && peak <= 16, String(peak));
  assert.equal(live, 0);
});

test("a failed body read rejects the entire context and stops dispatching more reads", async () => {
  const { db, put } = await fixture();
  for (let i = 0; i < 50; i++) {
    const id = "x" + i;
    await put("c00#DOC#" + id, { id, userId, courseId: "c00", kind: "document", materialStored: true, type: "Schedule" });
  }
  let started = 0;
  const error = new Error("lost document body");
  db.readMaterial = async () => {
    if (++started === 1) throw error;
    await new Promise(resolve => setImmediate(resolve));
    return { text: deadline("another") };
  };
  await assert.rejects(db.listScheduleContext(userId), reason => reason === error);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(started <= 16, String(started));
});
