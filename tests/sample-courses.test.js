"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { ensureSampleCourses, sampleChatFiles } = require("../lib/sample-courses");
const chat = require("../lib/chat-file-library");

test("each student gets their own editable readings, stable file references and permanent deletions", async t => {
  const db = new StudyBridgeDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-sample-test-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  db.dynamo = null;
  db.local.file = path.join(dir,"db.json");
  await db.local.write(s=>Object.assign(s.users,{alice:{id:"alice"},bob:{id:"bob"}}));
  await Promise.all(["alice","alice","bob"].map(id=>ensureSampleCourses(db,id)));
  const [a,b] = await Promise.all(["alice","bob"].map(id=>db.listCourses(id)));
  assert.equal(a.length,2);assert.equal(b.length,2);
  assert.deepEqual(await db.getUser("alice"),{id:"alice"});
  const scheduled = require("../lib/import-courses").prepareCourses("alice",["ECON101"],a);
  assert.equal(scheduled.createdCourses.length,1);
  assert.ok(!a.some(sample=>sample.id===scheduled.createdCourses[0].id));
  for (const course of a) {
    assert.ok(!b.some(other=>other.id===course.id));
    const docs = await sampleChatFiles(db,"alice",course);
    assert.equal(docs.length,3);
    const files = await chat.list(db,"alice",course.id,"default",course);
    assert.equal(files.length,3);
    const picked = await chat.resolve(db,"alice",course.id,"default","file 1",course);
    assert.equal(picked[0].text,files[0].sample.text);
    // Editing the reading updates its content without renumbering it.
    await db.updateDocument("alice",course.id,files[0].reference.slice(4),{text:"Updated reading"});
    const edited = await chat.resolve(db,"alice",course.id,"default","file 1",course);
    assert.equal(edited[0].text,"Updated reading");
  }
  await db.deleteCourse("alice",a[0].id);
  await ensureSampleCourses(db,"alice");
  assert.equal((await db.listCourses("alice")).length,1);
  assert.equal((await db.listCourses("bob")).length,2);
});

test("Dynamo seeds both courses and all documents in one conditional transaction", async () => {
  const {store,calls} = memoryDynamo();
  const db = {dynamo:store};
  await Promise.all([ensureSampleCourses(db,"alice"),ensureSampleCourses(db,"alice")]);
  await ensureSampleCourses(db,"alice");
  const write = calls.find(c=>c.target==="TransactWriteItems").body.TransactItems;
  assert.equal(write.length,9);
  for (const item of write) assert.equal(item.Put.ConditionExpression,"attribute_not_exists(pk)");
  assert.equal(write.filter(item=>item.Put.Item.type.S==="course").length,2);
  assert.equal(write.filter(item=>item.Put.Item.type.S==="document").length,6);
});

test("either private beta seed marker prevents re-creation, including after a failed repair and restart", async t => {
  const betaSamples = (database, id) => ensureSampleCourses(database, id, { legacyLocalMarker: true });
  const db = new StudyBridgeDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-sample-compat-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  db.dynamo = null;
  db.local.file = path.join(dir, "db.json");
  await db.local.write(state => {
    state.users = { old: { id: "old", betaSampleCoursesAdded: true }, recent: { id: "recent" }, fresh: { id: "fresh" } };
    state.sampleCourseSeeds = { recent: true };
  });
  const persist = t.mock.method(db.local, "save");
  persist.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
  await assert.rejects(betaSamples(db, "recent"), /disk full/);
  assert.equal((await db.getUser("recent")).betaSampleCoursesAdded, undefined);
  for (const id of ["old", "recent", "fresh"]) {
    await Promise.all([betaSamples(db, id), betaSamples(db, id)]);
  }
  const saves = persist.mock.callCount();
  await betaSamples(db, "unknown");
  await betaSamples(db, "fresh");
  assert.equal(persist.mock.callCount(), saves);
  const snapshot = JSON.parse(await fs.readFile(db.local.file, "utf8"));
  for (const id of ["old", "recent", "fresh"]) {
    assert.equal(snapshot.users[id].betaSampleCoursesAdded, true);
    assert.equal(snapshot.sampleCourseSeeds[id], true);
  }
  assert.deepEqual(Object.values(snapshot.courses).map(c => c.userId), ["fresh","fresh"]);
  assert.equal(Object.keys(snapshot.documents).length, 6);
  assert.equal(snapshot.users.unknown, undefined);
  const reopened = new StudyBridgeDatabase();
  reopened.dynamo = null;
  reopened.local.file = db.local.file;
  await Promise.all(["old", "recent", "fresh"].map(id => betaSamples(reopened, id)));
  assert.deepEqual(await reopened.local.load(), snapshot);
});
