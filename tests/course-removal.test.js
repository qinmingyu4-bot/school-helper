"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const files = require("../lib/material-files");
const { memoryDynamo } = require("./helpers/community-dynamo");

const ids = ["alice", "math", "d"];
const pdf = "DOCFILE#d#PDF", index = "STUDYINDEX#" + files.hash(JSON.stringify("doc:d")) + "#r";
const remove = (db, target) => target === "course" ? db.deleteCourse("alice", "math") : db.deleteDocument(...ids);

async function fixture(t, mode) {
  const db = Object.create(StudyBridgeDatabase.prototype);
  if (mode === "local") {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-removal-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    db.local = new LocalStore(path.join(dir, "db.json"));
  } else {
    db.dynamo = memoryDynamo().store;
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, op === "Query" ? { Limit: 100, ...body } : body);
  }
  await db.createCourse({ userId: "alice", id: "math" });
  await db.createDocument({ userId: "alice", courseId: "math", id: "d", text: "x".repeat(61000) });
  for (const id of [pdf, index, "DOCFILE#d2#PDF", "CHAT#source"]) await db.writeMaterial("alice", "math", id, { id });
  const note = { userId: "alice", courseId: "math", kind: "courseNotes", documentId: "d", sk: "COURSE#math#NOTES#d#1" };
  if (db.dynamo) await db.dynamo.put("USER#alice", note.sk, note.kind, note);
  else await db.local.write(state => { state.courseNotes = { page: note }; });
  return db;
}

async function verify(db, target = null) {
  if (db.local) db.local = new LocalStore(db.local.file);
  assert.equal(Boolean(await db.getCourse("alice", "math")), target !== "course");
  const doc = await db.readDocumentContent(...ids);
  assert.equal(doc?.text.length, target ? undefined : 61000);
  const note = db.dynamo ? await db.dynamo.get("USER#alice", "COURSE#math#NOTES#d#1") : await db.local.read(s => s.courseNotes.page);
  assert.equal(Boolean(note), !target);
  for (const id of [pdf, index, "DOCFILE#d2#PDF", "CHAT#source"]) {
    const read = db.readMaterial("alice", "math", id);
    if (target === "course" || (target === "document" && [pdf, index].includes(id))) {
      if (db.dynamo) await assert.rejects(read, { materialIssue: "missing" });
      else assert.equal(await read, null);
    } else assert.deepEqual(await read, { id });
  }
}

for (const target of ["course", "document"]) {
  test("local " + target + ": one durable save, including notes and file references, before unlinking files", async t => {
    const db = await fixture(t, "local");
    const save = db.local.save.bind(db.local);
    db.local.save = draft => {
      if (!(target === "course" ? draft.courses.math : draft.documents.d)) throw new Error("simulated disk full");
      return save(draft);
    };
    await assert.rejects(remove(db, target), /simulated disk full/);
    await verify(db);
    await db.deleteCourse("bob", "math");
    await db.deleteDocument("bob", "math", "d");
    await db.deleteDocument("alice", "other", "d");
    await verify(db);
    let saves = 0;
    const persist = db.local.save.bind(db.local);
    db.local.save = draft => { saves++; return persist(draft); };
    await remove(db, target);
    assert.equal(saves, 1);
    await verify(db, target);
    const entries = await fs.readdir(files.root(db.local.file), { recursive: true });
    assert.equal(entries.filter(name => name.endsWith(".json")).length, target === "course" ? 0 : 2);
  });

  test("DynamoDB " + target + ": a competing change preserves the parent, notes, original and index", async t => {
    const db = await fixture(t, "dynamo");
    const transact = db.dynamo.transactPut.bind(db.dynamo);
    db.dynamo.transactPut = async records => {
      const first = records[0];
      assert.ok(first.deleteOnly && first.expectedData);
      await db.dynamo.put(first.pk, first.sk, target, { ...first.expectedData, updatedAt: "changed" });
      return transact(records);
    };
    await assert.rejects(remove(db, target), { statusCode: 409 });
    await verify(db);
    db.dynamo.transactPut = transact;
    await remove(db, target);
    await verify(db, target);
  });

  test("DynamoDB " + target + ": a detached cleanup retries once and can be resumed after an outage", async t => {
    const db = await fixture(t, "dynamo");
    let failures = 0;
    const transact = db.dynamo.transactPut.bind(db.dynamo);
    db.dynamo.transactPut = records => {
      if (records.some(record => record.pk.startsWith("MATERIAL#"))) {
        assert.ok(records[0].checkOnly && records[0].createOnly);
        failures++;
        throw new Error("simulated outage");
      }
      return transact(records);
    };
    await assert.rejects(remove(db, target), /simulated outage/);
    assert.equal(failures, 2);
    db.dynamo.transactPut = transact;
    await remove(db, target);
    await verify(db, target);
  });
}

test("DynamoDB course cleanup preserves a similarly named course, its notes and its queued job", async t => {
  const db = await fixture(t, "dynamo");
  await db.createCourse({ id: "math2", userId: "alice" });
  const pk = "USER#alice", sk = "COURSE#math2#NOTES#d#1";
  const note = { sk, userId: "alice", courseId: "math2", kind: "courseNotes" };
  await db.dynamo.put(pk, sk, note.kind, note);
  for (const courseId of ["math", "math2"]) {
    const job = { userId: "alice", courseId, kind: "studyJob", id: "j" + courseId };
    await db.dynamo.put(pk, "COURSE#" + courseId + "#STUDYJOB#" + job.id, "studyJob", job);
    await db.dynamo.put("STUDY_QUEUE", "JOB#" + job.id, "studyQueue", job);
  }
  await db.deleteCourse("alice", "math");
  assert.deepEqual(await db.dynamo.query(pk, "COURSE#math#"), []);
  assert.deepEqual(await db.dynamo.get(pk, sk), note);
  assert.ok(await db.getCourse("alice", "math2"));
  assert.deepEqual((await db.dynamo.query("STUDY_QUEUE")).map(job => job.courseId), ["math2"]);
});

test("DynamoDB post-delete cleanup stops if the same document id is reused", async t => {
  const db = await fixture(t, "dynamo");
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async records => {
    if (records[0].checkOnly) {
      db.dynamo.transactPut = transact;
      await db.createDocument({ userId: "alice", courseId: "math", id: "d", text: "replacement" });
      await db.writeMaterial("alice", "math", pdf, { name: "replacement" });
    }
    return transact(records);
  };
  await assert.rejects(db.deleteDocument(...ids), { code: "TransactionCanceledException" });
  assert.equal((await db.readDocumentContent(...ids)).text, "replacement");
  assert.equal((await db.readMaterial("alice", "math", pdf)).name, "replacement");
});

test("local cleanup does not unlink a file whose id was reused after the commit", async t => {
  const db = await fixture(t, "local");
  const write = db.local.write.bind(db.local);
  db.local.write = async (...args) => {
    db.local.write = write;
    const result = await write(...args);
    await db.createDocument({ userId: "alice", courseId: "math", id: "d", text: "replacement" });
    await db.writeMaterial("alice", "math", pdf, { name: "replacement" });
    return result;
  };
  await db.deleteDocument(...ids);
  db.local = new LocalStore(db.local.file);
  assert.equal((await db.readDocumentContent(...ids)).text, "replacement");
  assert.equal((await db.readMaterial("alice", "math", pdf)).name, "replacement");
});

test("DynamoDB multi-batch deletion resumes after a transient failure", async t => {
  const db = await fixture(t, "dynamo");
  for (let i = 0; i < 12; i++) await db.writeMaterial("alice", "math", "DOCFILE#d#image" + i, { i });
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  let batches = 0;
  db.dynamo.transactPut = records => {
    assert.ok(records.length <= 9);
    if (records.some(r => r.pk.startsWith("MATERIAL#")) && ++batches === 2) throw new Error("transient");
    return transact(records);
  };
  await db.deleteDocument(...ids);
  assert.ok(batches > 2);
  await verify(db, "document");
  assert.deepEqual(await db.dynamo.query("MATERIAL#alice#math", "DOCFILE#d#"), []);
});

test("DynamoDB course deletion never clears another owner's global queue entry", async t => {
  const db = await fixture(t, "dynamo");
  const job = { userId: "alice", courseId: "math", kind: "studyJob", id: "job", status: "queued" };
  const other = { userId: "bob", courseId: "math", id: "job", active: true };
  await db.dynamo.put("USER#alice", "COURSE#math#STUDYJOB#job", "studyJob", job);
  await db.dynamo.put("STUDY_QUEUE", "JOB#job", "studyQueue", other);
  await db.deleteCourse("alice", "math");
  assert.deepEqual(await db.dynamo.get("STUDY_QUEUE", "JOB#job"), other);
  assert.deepEqual(await db.dynamo.query("USER#alice", "COURSE#math#"), []);
});

test("DynamoDB checks whether the parent still exists after a lost response", async t => {
  const db = await fixture(t, "dynamo");
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  db.dynamo.transactPut = async () => { throw new Error("before commit"); };
  await assert.rejects(db.deleteCourse("alice", "math"), /before commit/);
  await verify(db);
  db.dynamo.transactPut = async records => {
    db.dynamo.transactPut = transact;
    await transact(records);
    throw new Error("after commit");
  };
  await db.deleteCourse("alice", "math");
  await verify(db, "course");
});

for (const mode of ["local", "DynamoDB"]) {
  test(mode + " deleted notebook requests stay closed after restart without retaining titles or original files", async t => {
    const db = await fixture(t, mode), courseGuard = await db.getCourse("alice", "math");
    const markers = async () => db.dynamo ? db.dynamo.query("USER#alice", "COURSE#math#REMOVEDNOTE#")
      : db.local.read(state => Object.values(state.removedNotes || {}));
    for (const record of [{ id: "doc_blank_" + "a".repeat(64), blankNote: true },
      { id: "doc_" + "0".repeat(36), originalFileName: "lecture.pdf", hasSourcePdf: true }]) {
      const original = "DOCFILE#" + record.id + "#PDF";
      const publish = () => db.createDocument({ ...record, userId: "alice", courseId: "math", text: "private", title: "personal" },
        { courseGuard, materials: record.hasSourcePdf ? [{ id: original, value: { text: "private" } }] : [] });
      await publish();
      await db.deleteDocument("alice", "math", record.id);
      if (db.local) db.local = new LocalStore(db.local.file);
      await assert.rejects(publish(), { code: "NoteRemoved", statusCode: 409 });
      assert.equal(await db.getDocumentHeader("alice", "math", record.id), null);
      if (db.dynamo) assert.deepEqual(await db.dynamo.query("MATERIAL#alice#math", original), []);
      else assert.equal(await db.readMaterial("alice", "math", original), null);
    }
    assert.equal((await markers()).length, 2);
    for (const row of await markers()) assert.deepEqual(Object.keys(row).sort(), ["courseId", "id", "kind", "userId"]);
    await db.deleteCourse("alice", "math");
    assert.deepEqual(await markers(), []);
  });
}
