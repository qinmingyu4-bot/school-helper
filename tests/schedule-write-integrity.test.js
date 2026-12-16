"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { normalizeBatch, storedItems } = require("../lib/schedule-batch");

const owner = ["alice", "math"];
const row = { title: "Quiz", kind: "DDL", startsAt: "2026-11-16T09:00", timeZone: "UTC", courseId: "math" };
const batch = (...items) => normalizeBatch({ items });
const target = doc => ({ courseId: doc.courseId, docId: doc.id });
const save = (db, ...items) => db.importScheduleBatch("alice", batch(...items));
const list = async db => storedItems(await db.listCourses("alice"), await db.listDocuments(...owner), "alice");

async function fixture(t, backend = "DynamoDB") {
  const db = Object.create(StudyBridgeDatabase.prototype);
  if (backend === "local") {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-schedule-write-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    db.local = new LocalStore(path.join(dir, "db.json"));
  } else {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, op === "Query" ? { Limit: 100, ...body } : body);
  }
  await db.createCourse({ userId: "alice", id: "math", name: "Mathematics" });
  return db;
}

function beforeCommit(db, action) {
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async records => {
    db.dynamo.transactPut = transact;
    await action(records);
    return transact(records);
  };
}

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " ID-only imports deduplicate replays and still distinguish different courses", async t => {
    const db = await fixture(t, mode);
    await db.createCourse({ userId: "alice", id: "eng", name: "English" });
    const result = await save(db, row, { ...row, course: "Mathematics" }, { ...row, courseId: "eng" });
    assert.equal(result.saved, 2);
    assert.equal(result.duplicates, 1);
    if (db.local) db.local = new LocalStore(db.local.file);
    assert.equal((await save(db, row)).saved, 0);
    assert.equal((await list(db)).length, 1);
    assert.equal((await db.listDocuments("alice", "eng")).length, 1);
    assert.equal(JSON.parse((await db.listDocuments(...owner))[0].text).course, "");
  });
}

test("DynamoDB losing a course during import rejects the entire batch without orphaning documents", async t => {
  const db = await fixture(t);
  await db.createCourse({ userId: "alice", id: "eng", name: "English" });
  beforeCommit(db, () => db.deleteCourse(...owner));
  await assert.rejects(save(db, row, { ...row, courseId: "eng" }), { statusCode: 404 });
  assert.deepEqual(await db.dynamo.query("USER#alice", "COURSE#math#"), []);
  assert.deepEqual(await db.listDocuments("alice", "eng"), []);
});

for (const change of ["batch edit", "ordinary edit", "large body", "new document"]) {
  test("DynamoDB import rechecks duplicates after a concurrent " + change, async t => {
    const db = await fixture(t);
    const [old] = (await save(db, { ...row, title: "First" })).records;
    const candidate = { ...row, course: "Mathematics" };
    beforeCommit(db, async () => {
      if (change === "batch edit") return db.manageScheduleItems("alice",
        { operation: "edit", items: [target(old)], patch: { title: row.title } });
      const text = JSON.stringify({ ...candidate, notes: change === "large body" ? "x".repeat(61000) : "new" });
      if (change === "new document") return db.createDocument({ ...old, id: "new", text });
      return db.updateDocument(...owner, old.id, { text }, old.updatedAt);
    });
    const result = await save(db, candidate);
    assert.equal(result.saved, 0);
    assert.equal(result.duplicates, 1);
    const matching = (await list(db)).filter(item => item.title === row.title);
    assert.equal(matching.length, 1);
    if (change === "large body") assert.equal(matching[0].notes.length, 61000);
  });
}

for (const change of ["batch delete", "ordinary delete"]) {
  test("DynamoDB an all-duplicate import respects a concurrent " + change, async t => {
    const db = await fixture(t);
    const [old] = (await save(db, row)).records;
    const read = db.listDocuments.bind(db);
    db.listDocuments = async (...args) => {
      db.listDocuments = read;
      const snapshot = await read(...args);
      if (change === "batch delete") await db.manageScheduleItems("alice", { operation: "delete", items: [target(old)] });
      else await db.deleteDocument(...owner, old.id);
      return snapshot;
    };
    await assert.rejects(save(db, row), { statusCode: 409 });
    assert.deepEqual(await list(db), []);
  });
}

test("DynamoDB a mixed import never recreates an event deleted after the duplicate check", async t => {
  const db = await fixture(t);
  const [old] = (await save(db, row)).records;
  beforeCommit(db, () => db.manageScheduleItems("alice", { operation: "delete", items: [target(old)] }));
  await assert.rejects(save(db, row, { ...row, title: "Candidate" }), { statusCode: 409 });
  assert.deepEqual(await list(db), [], "the new item must roll back with the stale duplicate");
});

test("DynamoDB duplicate identity matters even if a concurrent change keeps the same item count", async t => {
  const db = await fixture(t);
  const [old] = (await save(db, row)).records;
  beforeCommit(db, () => db.manageScheduleItems("alice", { operation: "edit", items: [target(old)], patch: { title: "New title" } }));
  await assert.rejects(save(db, row, { ...row, title: "New title" }), { statusCode: 409 });
  const items = await list(db);
  assert.deepEqual(items.map(item => [item.docId, item.title]), [[old.id, "New title"]]);
});

test("DynamoDB concurrent disjoint imports can still both succeed", async t => {
  const db = await fixture(t);
  beforeCommit(db, () => save(db, { ...row, title: "Unrelated" }));
  assert.equal((await save(db, row)).saved, 1);
  assert.deepEqual((await list(db)).map(item => item.title).sort(), ["Quiz", "Unrelated"]);
});

test("DynamoDB an interrupted import acknowledgement can be retried without duplicating a committed item", async t => {
  const db = await fixture(t);
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async writes => {
    db.dynamo.transactPut = transact;
    await transact(writes);
    throw new Error("lost response");
  };
  await assert.rejects(save(db, row), /lost response/);
  assert.equal((await save(db, row)).saved, 0);
  assert.equal((await list(db)).length, 1);
});

test("DynamoDB 80 different course targets require only one additional write, scoped to the importing user", async t => {
  const db = await fixture(t);
  const items = [];
  for (let i = 0; i < 80; i++) {
    const courseId = "c" + i;
    await db.createCourse({ id: courseId, userId: "alice", name: "Class " + i });
    items.push({ ...row, courseId, title: "Item " + i });
  }
  await db.createCourse({ id: "math", userId: "bob", name: "Mathematics" });
  const other = await db.importScheduleBatch("bob", batch(row));
  const before = await db.dynamo.get("USER#bob", "SCHEDULE#IMPORT");
  const calls = [];
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async records => { calls.push(records); return transact(records); };
  assert.equal((await save(db, ...items)).saved, 80);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 81);
  assert.ok(calls[0].every(record => record.pk === "USER#alice"));
  assert.equal(calls[0].filter(record => record.sk === "SCHEDULE#IMPORT").length, 1);
  assert.deepEqual(await db.dynamo.get("USER#bob", "SCHEDULE#IMPORT"), before);
  assert.equal((await db.listDocuments("bob", "math"))[0].id, other.records[0].id);
});
