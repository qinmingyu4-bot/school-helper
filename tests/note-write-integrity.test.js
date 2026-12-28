"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { create } = require("../lib/course-notes");
const { memoryDynamo } = require("./helpers/community-dynamo");

const ids = ["alice", "math", "notebook"];
const course = { id: "math", userId: "alice", name: "Math" };
const sheet = { userId: "alice", id: "notebook", courseId: "math", type: "Note", blankNote: true, title: "Old",
  sourcePageCount: 1, paperTemplate: "plain" };
const ink = color => ({ type: "pen", color, width: 0.003, points: [[0.1, 0.2], [0.3, 0.4]] });
const blue = { version: 0, items: [ink("#0000ff")] }, red = { version: 0, items: [ink("#ff0000")] };

async function fixture(t, mode) {
  const db = Object.create(StudyBridgeDatabase.prototype);
  if (mode === "local") {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-notes-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    db.local = new LocalStore(path.join(dir, "db.json"));
  } else {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, op === "Query" ? { Limit: 100, ...body } : body);
  }
  await db.createCourse(course);
  await db.createDocument(sheet);
  return { db, notes: create(db) };
}

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " concurrent saves of one version have one winner and preserve its ink after reopening", async t => {
    const { db, notes } = await fixture(t, mode);
    const other = create(db);
    const attempts = await Promise.allSettled([notes.save(...ids, 1, blue), other.save(...ids, 1, red)]);
    assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
    assert.equal(attempts.find(a => a.status === "rejected").reason.statusCode, 409);
    const winner = attempts.find(a => a.status === "fulfilled").value;
    if (db.local) db.local = new LocalStore(db.local.file);
    assert.equal(winner.version, 1);
    assert.deepEqual(await notes.read(...ids, 1), winner);
    await assert.rejects(notes.save(...ids, 1, { version: 0, items: [] }), { statusCode: 409 });
    assert.deepEqual(await notes.read(...ids, 1), winner);
  });

  test(mode + " a lost response keeps the saved version, a stale replay still reports conflict", async t => {
    const { db, notes } = await fixture(t, mode);
    const store = db.local || db.dynamo, method = db.local ? "write" : "transactPut";
    const commit = store[method].bind(store);
    store[method] = async (...args) => {
      store[method] = commit;
      await commit(...args);
      throw new Error("lost acknowledgement");
    };
    await assert.rejects(notes.save(...ids, 1, blue), /lost acknowledgement/);
    if (db.local) db.local = new LocalStore(db.local.file);
    await assert.rejects(notes.save(...ids, 1, blue), { statusCode: 409 });
    assert.deepEqual((await notes.readAll(...ids)).pages, [{ page: 1, version: 1, items: blue.items }]);
  });

  test(mode + " page bounds are checked at the write, and independent pages preserve their own versions", async t => {
    const { db, notes } = await fixture(t, mode);
    for (const page of [0, 1.5, 2]) await assert.rejects(notes.save(...ids, page, blue), { statusCode: 400 });
    assert.equal(await notes.appendPage(...ids, 1), 2);
    await assert.rejects(notes.appendPage(...ids, 1), { statusCode: 409 });
    await Promise.all([notes.save(...ids, 1, blue), notes.save(...ids, 2, red)]);
    assert.deepEqual((await notes.readAll(...ids)).pages,
      [{ page: 1, version: 1, items: blue.items }, { page: 2, version: 1, items: red.items }]);
    await db.createDocument({ ...sheet, id: "legacy", blankNote: false, hasSourcePdf: true, sourcePageCount: undefined });
    await notes.save("alice", "math", "legacy", 2, red);
    assert.deepEqual((await notes.read("alice", "math", "legacy", 2)).items, red.items);
  });

  test(mode + " deleting a source prevents delayed page, paper and append writes", async t => {
    const { db, notes } = await fixture(t, mode);
    await notes.save(...ids, 1, red);
    await db.deleteDocument(...ids);
    await assert.rejects(notes.save(...ids, 1, blue), { statusCode: 404 });
    await assert.rejects(notes.setTitle(...ids, "New", "Old"), { statusCode: 404 });
    await assert.rejects(notes.setPaper(...ids, "cornell", "plain"), { statusCode: 404 });
    await assert.rejects(notes.appendPage(...ids, 1), { statusCode: 404 });
    assert.deepEqual((await notes.readAll(...ids)).pages, []);
  });

  test(mode + " an orphaned note source cannot accept page, paper or append writes", async t => {
    const { db, notes } = await fixture(t, mode);
    if (db.local) await db.local.write(state => { delete state.courses.math; });
    else {
      const query = db.dynamo.query;
      db.dynamo.query = async () => { throw new Error("cleanup unavailable"); };
      await assert.rejects(db.deleteCourse("alice", "math"), /cleanup unavailable/);
      db.dynamo.query = query;
    }
    assert.equal(await db.getCourse("alice", "math"), null);
    assert.ok(await db.getDocumentHeader(...ids));
    await assert.rejects(notes.save(...ids, 1, red), { statusCode: 404 });
    await assert.rejects(notes.setTitle(...ids, "New", "Old"), { statusCode: 404 });
    await assert.rejects(notes.setPaper(...ids, "cornell", "plain"), { statusCode: 404 });
    await assert.rejects(notes.appendPage(...ids, 1), { statusCode: 404 });
    assert.deepEqual((await notes.readAll(...ids)).pages, []);
    assert.equal((await db.getDocumentHeader(...ids)).sourcePageCount, 1);
    assert.equal((await db.getDocumentHeader(...ids)).paperTemplate, "plain");
  });
}

for (const op of ["ink", "title", "paper", "append"]) {
  test("DynamoDB parent deleted between validation and commit rejects " + op, async t => {
    const { db, notes } = await fixture(t, "DynamoDB");
    const transact = db.dynamo.transactPut.bind(db.dynamo);
    db.dynamo.transactPut = async records => {
      db.dynamo.transactPut = transact;
      await db.dynamo.delete("USER#alice", "COURSE#math");
      return transact(records);
    };
    const change = op === "ink" ? notes.save(...ids, 1, red) :
      op === "title" ? notes.setTitle(...ids, "New", "Old") :
      op === "paper" ? notes.setPaper(...ids, "cornell", "plain") : notes.appendPage(...ids, 1);
    await assert.rejects(change, { statusCode: 409 });
    assert.deepEqual((await notes.readAll(...ids)).pages, []);
    const doc = await db.getDocumentHeader(...ids);
    assert.equal(doc.sourcePageCount, 1);
    assert.equal(doc.paperTemplate, "plain");
  });
}

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " an unavailable store leaves the previous page and its revision intact", async t => {
    const { db, notes } = await fixture(t, mode);
    const previous = await notes.save(...ids, 1, red);
    const store = db.local || db.dynamo, method = db.local ? "save" : "transactPut";
    const commit = store[method].bind(store);
    store[method] = async () => { throw new Error("persistence unavailable"); };
    await assert.rejects(notes.save(...ids, 1, { ...blue, version: 1 }), /persistence unavailable/);
    store[method] = commit;
    if (db.local) db.local = new LocalStore(db.local.file);
    assert.deepEqual(await notes.read(...ids, 1), previous);
    const retry = await notes.save(...ids, 1, { ...blue, version: 1 });
    assert.equal(retry.version, 2);
    assert.deepEqual(retry.items, blue.items);
  });

  test(mode + " inconsistent ownership in the stored header blocks all notebook changes", async t => {
    const { db, notes } = await fixture(t, mode);
    if (db.local) await db.local.write(state => { state.documents.notebook.userId = "bob"; });
    else await db.dynamo.put("USER#alice", "COURSE#math#DOC#notebook", "document", { ...sheet, userId: "bob" });
    await assert.rejects(notes.save(...ids, 1, red), { statusCode: 404 });
    await assert.rejects(notes.appendPage(...ids, 1), { statusCode: 404 });
    await assert.rejects(notes.setTitle(...ids, "New", "Old"), { statusCode: 404 });
    await assert.rejects(notes.setPaper(...ids, "cornell", "plain"), { statusCode: 404 });
    assert.deepEqual((await notes.readAll(...ids)).pages, []);
  });
}
