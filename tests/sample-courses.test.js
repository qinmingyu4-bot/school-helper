"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { ensureBetaSampleCourses, sampleChatFiles } = require("../lib/beta-sample-courses");
const chat = require("../lib/chat-file-library");
const backup = require("../lib/local-backup");

function openDatabase(file) {
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = file;
  return db;
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sb-beta-samples-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const db = openDatabase(path.join(root, "live", "beta.json"));
  await db.local.write(state => {
    state.users.alice = { id: "alice", role: "student" };
    state.users.bob = { id: "bob", role: "student" };
  });
  return { root, db };
}

test("concurrent private beta visits seed exactly two courses and six separate readings per owner", async t => {
  const { db } = await fixture(t);
  assert.equal(await ensureBetaSampleCourses(db.local, "missing"), false);
  const results = await Promise.all(["alice", "alice", "bob", "alice", "bob"].map(
    id => ensureBetaSampleCourses(db.local, id)));
  assert.deepEqual(results, [true, false, true, false, false]);
  const reopened = openDatabase(db.local.file);
  const courseIds = new Set(), documentIds = new Set();
  for (const owner of ["alice", "bob"]) {
    const other = owner === "alice" ? "bob" : "alice";
    assert.equal(await ensureBetaSampleCourses(reopened.local, owner), false);
    assert.equal((await reopened.getUser(owner)).betaSampleCoursesAdded, true);
    const courses = await reopened.listCourses(owner);
    assert.deepEqual(courses.map(c => c.name.split(" · ")[0]).sort(), ["ECON 101", "STAT 101"]);
    for (const course of courses) {
      courseIds.add(course.id);
      assert.equal(await reopened.getCourse(other, course.id), null);
      assert.deepEqual(await sampleChatFiles(reopened, other, course), []);
      const files = await sampleChatFiles(reopened, owner, course);
      assert.equal(files.length, 3);
      assert.deepEqual(files.map(f => f.id).sort(), course.sampleDocumentIds.map(id => "doc:" + id).sort());
      for (const file of files) {
        const id = file.id.slice(4);
        documentIds.add(id);
        const note = await reopened.readDocumentContent(owner, course.id, id);
        assert.ok(note.text.trim());
        assert.deepEqual(file, { id: "doc:" + id, name: note.title, kind: "text", text: note.text });
        assert.equal(await reopened.readDocumentContent(other, course.id, id), null);
        assert.equal(await reopened.updateDocument(other, course.id, id, { text: "wrong owner" }), null);
      }
    }
  }
  assert.equal(courseIds.size, 4);
  assert.equal(documentIds.size, 12);
  assert.deepEqual(await reopened.listCourses("missing"), []);
  assert.equal(await reopened.local.read(s => Object.keys(s.documents).length), 12);
});

test("a rejected seed write leaves no marker or partial samples and the next visit can retry", async t => {
  const { db } = await fixture(t);
  const save = db.local.save;
  db.local.save = async () => { throw new Error("synthetic write failure"); };
  try {
    await assert.rejects(ensureBetaSampleCourses(db.local, "alice"), /synthetic write failure/);
  } finally {
    db.local.save = save;
  }
  for (const reader of [db, openDatabase(db.local.file)]) {
    assert.equal((await reader.getUser("alice")).betaSampleCoursesAdded, undefined);
    assert.deepEqual(await reader.listCourses("alice"), []);
    assert.deepEqual(await reader.local.read(s => Object.keys(s.documents)), []);
  }
  assert.equal(await ensureBetaSampleCourses(db.local, "alice"), true);
  assert.equal(await db.local.read(s => Object.keys(s.documents).length), 6);
});

test("only beta chat exposes sample references and editing or deleting a reading preserves the other numbers", async t => {
  const { db } = await fixture(t);
  const previous = process.env.STUDYBRIDGE_PRIVATE_BETA;
  t.after(() => {
    if (previous === undefined) delete process.env.STUDYBRIDGE_PRIVATE_BETA;
    else process.env.STUDYBRIDGE_PRIVATE_BETA = previous;
  });
  await ensureBetaSampleCourses(db.local, "alice");
  const [course] = await db.listCourses("alice");
  const list = () => chat.list(db, "alice", course, "default");
  process.env.STUDYBRIDGE_PRIVATE_BETA = "false";
  assert.deepEqual(await list(), []);
  process.env.STUDYBRIDGE_PRIVATE_BETA = "true";
  const entries = await list();
  assert.deepEqual(entries.map(e => e.number), [1, 2, 3]);
  assert.deepEqual(await chat.list(db, "bob", course, "default"), []);
  const id = entries[0].reference.slice(4);
  await db.updateDocument("alice", course.id, id, { text: "Alice edited this note" });
  const [updated] = await chat.resolve(db, "alice", course, "default", "文件一");
  assert.equal(updated.id, entries[0].reference);
  assert.equal(updated.text, "Alice edited this note");
  await db.deleteDocument("bob", course.id, id);
  assert.equal((await db.readDocumentContent("alice", course.id, id)).text, updated.text);
  await db.deleteDocument("alice", course.id, id);
  assert.equal(await ensureBetaSampleCourses(db.local, "alice"), false);
  assert.deepEqual(await list(), entries.slice(1));
  await assert.rejects(chat.resolve(db, "alice", course, "default", "file 1"), { statusCode: 400 });
  const [second] = await chat.resolve(db, "alice", course, "default", "file 2");
  assert.equal(second.id, entries[1].reference);
});

test("explicit sample IDs and legacy course timestamps exclude unrelated personal notes", async t => {
  const { db } = await fixture(t);
  await ensureBetaSampleCourses(db.local, "alice");
  const [course] = await db.listCourses("alice");
  const files = await sampleChatFiles(db, "alice", course);
  assert.equal(files.length, 3);
  await db.local.write(state => {
    state.documents.private = { id: "private", userId: "alice", courseId: course.id,
      title: "Personal note", text: "Never seed this note", createdAt: course.createdAt };
  });
  assert.deepEqual(await sampleChatFiles(db, "alice", course), files);
  await db.local.write(state => {
    delete state.courses[course.id].sampleDocumentIds;
    state.documents.private.createdAt = new Date(Date.parse(course.createdAt) + 1).toISOString();
  });
  const legacy = await db.getCourse("alice", course.id);
  assert.deepEqual(await sampleChatFiles(db, "alice", legacy), files);
  assert.deepEqual(await sampleChatFiles(db, "alice", { ...legacy, name: "Personal course" }), []);
  assert.deepEqual(await sampleChatFiles(db, "alice", { ...legacy, term: "Fall" }), []);
  assert.deepEqual(await sampleChatFiles(db, "alice", { ...legacy, sampleDocumentIds: [] }), []);
});

test("deleted beta courses stay deleted across restarts and only an isolated earlier restore recovers them", async t => {
  const { db, root } = await fixture(t);
  for (const owner of ["alice", "bob"]) await ensureBetaSampleCourses(db.local, owner);
  const [removed, kept] = await db.listCourses("alice");
  const bob = await db.listCourses("bob");
  const files = await sampleChatFiles(db, "alice", removed);
  const daily = path.join(root, "snapshots", "before.json");
  await backup.dailySnapshot(db, daily);
  await db.deleteCourse("alice", removed.id);
  const current = openDatabase(db.local.file);
  assert.equal(await ensureBetaSampleCourses(current.local, "alice"), false);
  assert.deepEqual(await current.listCourses("alice"), [kept]);
  assert.deepEqual(await current.listDocuments("alice", removed.id), []);
  assert.deepEqual(await sampleChatFiles(current, "alice", removed), []);
  assert.deepEqual(await current.listCourses("bob"), bob);
  const target = path.join(root, "restored");
  await backup.restore(daily, target, true);
  const restored = openDatabase(backup.layout(target).db);
  assert.equal(await ensureBetaSampleCourses(restored.local, "alice"), false);
  assert.deepEqual(await restored.listCourses("alice"), [removed, kept]);
  assert.deepEqual(await sampleChatFiles(restored, "alice", removed), files);
  assert.deepEqual(await sampleChatFiles(restored, "bob", removed), []);
  await assert.rejects(backup.restore(daily, target, true), { code: "EEXIST" });
  assert.deepEqual(await openDatabase(db.local.file).listCourses("alice"), [kept]);
});
