"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { StudyBridgeDatabase } = require("../lib/database");
const files = require("../lib/material-files");
const { memoryDynamo } = require("./helpers/community-dynamo");

const ids = ["alice", "course", "doc"];
const pk = "MATERIAL#alice#course";
const source = { id: "DOCFILE#doc#PDF", value: { name: "Notes.pdf", dataUrl: "a".repeat(61000) } };
const doc = { userId: "alice", courseId: "course", id: "doc", title: "Notes", type: "PDF",
  hasSourcePdf: true, text: "讲义".repeat(31000) };

async function setup(t, mode) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-course-publication-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.local.file = path.join(dir, "db.json");
  db.dynamo = mode === "dynamo" ? memoryDynamo().store : null;
  if (db.dynamo) {
    const call = db.dynamo.call;
    db.dynamo.call = (op, body) => call(op, op === "Query" ? { Limit: 100, ...body } : body);
  }
  const courseGuard = await db.createCourse({ userId: "alice", id: "course", name: "Math" });
  const publish = (record = doc, materials = [source]) => db.createDocument(record, { courseGuard, materials });
  return { db, publish };
}

async function assertAbsent(db) {
  db.local.state = null;
  assert.equal(await db.getDocumentHeader(...ids), null);
  if (db.dynamo) {
    assert.deepEqual((await db.dynamo.query(pk)).map(row => row.sk), []);
  } else {
    assert.deepEqual(await db.local.read(state => Object.keys(state.materials || {})), []);
    const entries = await fs.readdir(path.dirname(db.local.file), { recursive: true, withFileTypes: true });
    assert.deepEqual(entries.filter(e => e.isFile()).map(e => e.name), ["db.json"]);
  }
}

async function assertIntact(db) {
  db.local.state = null;
  const saved = await db.readDocumentContent(...ids);
  assert.ok(saved?.text === doc.text && saved.hasSourcePdf);
  const pdf = await db.readMaterial("alice", "course", source.id);
  assert.ok(pdf?.name === source.value.name && pdf.dataUrl === source.value.dataUrl);
}

for (const mode of ["local", "dynamo"]) {
  test(mode + ": a course removed during parsing cannot acquire a document or orphaned bytes", async t => {
    const { db, publish } = await setup(t, mode);
    await db.deleteCourse("alice", "course");
    await assert.rejects(publish());
    assert.equal(await db.getCourse("alice", "course"), null);
    await assertAbsent(db);
  });

  test(mode + ": a conflicting long document cannot replace a committed body or source", async t => {
    const { db, publish } = await setup(t, mode);
    await publish();
    await assert.rejects(publish({ ...doc, text: "y".repeat(61000) }, [{ id: source.id, value: { name: "Other" } }]));
    await assertIntact(db);
  });

  test(mode + ": a lost commit acknowledgement never removes published material", async t => {
    const { db, publish } = await setup(t, mode);
    const store = db.dynamo || db.local, method = db.dynamo ? "transactPut" : "write";
    const commit = store[method].bind(store);
    const interrupted = new Error("simulated lost response");
    let lost = false;
    store[method] = async (...args) => {
      const result = await commit(...args);
      if (!lost && await db.getDocumentHeader(...ids)) {
        lost = true;
        throw interrupted;
      }
      return result;
    };
    // Either a confirmed commit or an uncertain response must leave a readable record.
    await publish().catch(error => assert.equal(error, interrupted));
    assert.ok(lost);
    await assertIntact(db);
  });

  test(mode + ": an index prepared before an edit or deletion cannot publish late", async t => {
    const { db, publish } = await setup(t, mode);
    const index = require("../lib/study-index").createStudyIndex({ db });
    const sourceFor = text => ({ id: "doc:doc", name: doc.title, text });
    const prepare = text => index.prepare("alice", "course", sourceFor(text));
    const write = db.writeMaterial.bind(db);
    await publish();
    // A current, hydrated long document must match its stored header.
    const initial = await prepare(doc.text);
    assert.ok(initial.revision);
    await db.deleteMaterials("alice", "course", "STUDYINDEX#");
    let races = 0;
    for (const action of ["edit", "delete"]) {
      const [current] = await db.listDocuments("alice", "course");
      db.writeMaterial = async (...args) => {
        db.writeMaterial = write;
        races++;
        if (action === "edit") await db.updateDocument(...ids, { text: "New revision" }, current.updatedAt);
        else await db.deleteDocument(...ids);
        return write(...args);
      };
      await assert.rejects(prepare(current.text));
      if (db.dynamo) {
        assert.deepEqual((await db.dynamo.query(pk, "STUDYINDEX#")).map(row => row.sk), []);
      } else {
        assert.equal(await db.readMaterial("alice", "course", index.materialId(sourceFor(current.text))), null);
      }
    }
    assert.equal(races, 2);
    await assertAbsent(db);
  });

  test(mode + ": a failed source write cannot publish a partial document", async t => {
    const { db, publish } = await setup(t, mode);
    const failure = new Error("simulated write failure");
    let failed = false;
    if (db.dynamo) {
      const put = db.dynamo.put.bind(db.dynamo);
      db.dynamo.put = async (partition, key, type, data, ...rest) => {
        if (key.startsWith(source.id + "#PART#") && data.index === 1) { failed = true; throw failure; }
        return put(partition, key, type, data, ...rest);
      };
    } else {
      t.mock.method(files, "write", async () => { failed = true; throw failure; });
    }
    await assert.rejects(publish());
    assert.ok(failed);
    await assertAbsent(db);
  });
}

test("a failed local database save removes staged files without changing the durable snapshot", async t => {
  const { db, publish } = await setup(t, "local");
  const before = await fs.readFile(db.local.file, "utf8");
  const save = db.local.save.bind(db.local);
  db.local.save = async state => {
    if (state.documents.doc) throw new Error("simulated disk full");
    return save(state);
  };
  await assert.rejects(publish());
  assert.equal(await fs.readFile(db.local.file, "utf8"), before);
  await assertAbsent(db);
});

test("a rejected DynamoDB transaction removes only the revisions owned by this request", async t => {
  const { db, publish } = await setup(t, "dynamo");
  const sk = "DOC#doc#PART#previous#000000";
  await db.dynamo.put(pk, sk, "materialPart", { sk, text: "keep" });
  let staged = false;
  db.dynamo.transactPut = async () => {
    const parts = await db.dynamo.query(pk);
    staged = parts.some(row => row.sk.startsWith(source.id + "#PART#")) &&
      parts.some(row => row.sk.startsWith("DOC#doc#PART#") && row.sk !== sk);
    throw Object.assign(new Error("rejected"), { code: "TransactionCanceledException",
      cancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
  };
  await assert.rejects(publish());
  assert.ok(staged);
  assert.equal(await db.getDocumentHeader(...ids), null);
  assert.deepEqual((await db.dynamo.query(pk)).map(row => row.sk), [sk]);
  assert.equal((await db.dynamo.get(pk, sk)).text, "keep");
});
