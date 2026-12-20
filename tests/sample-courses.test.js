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

test("private compatible readers preserve both seeding markers and permanent deletions on reopen", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-beta-samples-"));
  t.after(() => fs.rm(dir,{ recursive:true, force:true }));
  function open() {
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local.file = path.join(dir, "db.json");
    return db;
  }
  let db = open();
  await db.local.write(s => Object.assign(s.users, {
    old: {id:"old",betaSampleCoursesAdded:true}, newer: {id:"newer"}
  }));
  await ensureSampleCourses(db, "old");
  assert.equal((await db.listCourses("old")).length, 0);
  await ensureSampleCourses(db, "newer");
  const [remove,keep] = await db.listCourses("newer");
  await db.deleteCourse("newer",remove.id);
  db = open();
  await Promise.all(["old","newer"].map(id => ensureSampleCourses(db,id)));
  assert.equal((await db.listCourses("old")).length, 0);
  assert.deepEqual((await db.listCourses("newer")).map(c => c.id), [keep.id]);
  assert.equal((await sampleChatFiles(db,"newer",keep)).length, 3);
});
