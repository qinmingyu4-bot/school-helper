"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path"), os = require("node:os"), fs = require("node:fs/promises");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { DynamoStore } = require("../lib/aws-dynamodb");

async function fixture(t, writeMode = "grouped") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-path-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local = new LocalStore(path.join(dir, "test.json"), { writeMode });
  const course = await db.createCourse({ id:"math", userId:"a", name:"Math" });
  const save = t.mock.method(db.local, "save");
  const read = () => new LocalStore(db.local.file, { writeMode }).load();
  return {db, save, course, read};
}

for (const mode of ["grouped", "serial"]) {
  test(mode + " course archive no-ops, failed writes and conflicting ownership never replace data", async t => {
    const {db,save,course,read} = await fixture(t, mode);
    assert.equal(await db.setCourseArchived("b","math",true),null);
    assert.deepEqual(await db.setCourseArchived("a","math",false),course);
    assert.equal(await db.renameConversation("a","math","missing","x"),null);
    assert.equal(save.mock.callCount(),0);
    await assert.rejects(db.createCourse({...course,userId:"b"}), e=>e.statusCode===409);
    await assert.rejects(db.createCourse({...course,name:"other"}), e=>e.statusCode===409);
    save.mock.mockImplementationOnce(async()=>{throw Error("simulated write failure");});
    await assert.rejects(db.setCourseArchived("a","math",true), /simulated/);
    assert.deepEqual((await read()).courses.math,course);
    const a = await db.setCourseArchived("a","math",true);
    assert.ok(a.archivedAt);
    assert.deepEqual(await db.setCourseArchived("a","math",true),a);
    assert.equal(save.mock.callCount(),2);
    assert.deepEqual((await read()).courses.math,a);
  });
  test(mode + " concurrent notes, conversations and office versions preserve ordering and ownership on reopen", async t => {
    const {db,save,course,read} = await fixture(t, mode);
    const note = {id:"n",courseId:"math",userId:"a",text:"one"};
    const project = {id:"p",userId:"a",content:"first"};
    const answers = await Promise.allSettled([
      db.createDocument(note,{courseGuard:course}),
      db.createDocument({...note,text:"duplicate"},{courseGuard:course}),
      db.createConversation("a","math","topic",{courseGuard:course}),
      db.saveOfficeProject(project),
      db.saveOfficeProject({...project,content:"wrong"}),
      db.createCourse({id:"other",userId:"b"}),
      db.setUserAppearance("a",{theme:"sage"}),
      db.setUserAppearance("b",{theme:"navy"})
    ]);
    assert.deepEqual(answers.map(a=>a.status==="fulfilled"?200:a.reason.statusCode),[200,409,200,200,409,200,200,200]);
    assert.equal(save.mock.callCount(),mode==="grouped"?1:6);
    const state = await read();
    assert.equal(state.documents.n.text,"one");
    assert.equal(state.officeProjects.p.content,"first");
    assert.equal(Object.values(state.conversations)[0].title,"topic");
    assert.equal(state.courses.other.userId,"b");
    assert.equal(state.appearances.a.theme,"sage");
    assert.equal(state.appearances.b.theme,"navy");
    await Promise.all([db.setUserAppearance("a",{theme:"sage"}),db.setUserAppearance("b",{theme:"navy"})]);
    assert.equal(save.mock.callCount(),mode==="grouped"?1:6);
  });
}

test("local creative and archive operations refuse mismatched records", async t => {
  const {db,read} = await fixture(t);
  const record = {id:"x", userId:"b",status:"ready",createdAt:"2026-01-01"};
  await db.saveCreativeJob(record);
  await assert.rejects(db.saveCreativeJob({...record,userId:"a"}),e=>e.statusCode===409);
  await db.local.write(s=>{s.creativeJobs.bad=record;s.courses.math.id="foreign";});
  assert.equal(await db.getCreativeJob("b","bad"),null);
  assert.deepEqual(await db.listCreativeJobs("b"),[record]);
  assert.equal(await db.setCourseArchived("a","math",true),null);
  assert.equal((await read()).courses.math.archivedAt,undefined);
});

test("creative get and list exclude foreign or misplaced jobs before reconciliation, including Dynamo pages", async t => {
  const {db} = await fixture(t);
  const record = {id:"j",userId:"a",createdAt:"2026-01-01",status:"ready"};
  db.dynamo = Object.create(DynamoStore.prototype);
  db.dynamo.get = async () => ({...record,userId:"b"});
  assert.equal(await db.getCreativeJob("a","j"),null);
  db.dynamo.get = async () => ({...record,id:"other"});
  assert.equal(await db.getCreativeJob("a","j"),null);
  const row = (id,rec) => ({pk:{S:"USER#a"},sk:{S:"CREATIVE#"+id},data:{S:JSON.stringify(rec)}});
  db.dynamo.call = async (_, query) => query.ExclusiveStartKey ? {Items:[row("j",record)]} :
    {Items:[row("wrong",record),row("k",{...record,id:"k",userId:"b"})],LastEvaluatedKey:{sk:{S:"last"}}};
  assert.deepEqual(await db.listCreativeJobs("a"),[record]);
});

for (const backend of ["local", "dynamo"]) {
  test(backend + " rejects displaced identity and session records without rejecting older sparse sessions", async t=>{
    const {db}=await fixture(t);
    const a={id:"a",email:"a@example.test",profile:{sbId:"12345678"}};
    const b={id:"b",email:"b@example.test"};
    const sessions={ ok:{userId:"a",expiresAt:1},wrong:{userId:"b",tokenHash:"other"} };
    if(backend==="local") {
      await db.local.write(s=>{s.users={a,b,wrong:b};s.emailIndex={[a.email]:"b",[b.email]:"b"};s.sessions=sessions;});
    } else {
      db.dynamo={get:async pk=>pk.startsWith("EMAIL#")?{userId:"b"}:
        pk.startsWith("SESSION#")?sessions[pk.slice(8)]:pk==="USER#a"?a:b};
    }
    assert.equal(await db.getUser("wrong"),null);
    assert.deepEqual(await db.getUser("a"),a);
    assert.equal(await db.findUserByEmail(a.email),null);
    assert.deepEqual(await db.findUserByEmail(b.email),b);
    assert.equal(await db.getSession("wrong"),null);
    assert.deepEqual(await db.getSession("ok"),sessions.ok);
  });
}
test("local SB ID login requires a unique correctly indexed owner", async t=>{
  const {db}=await fixture(t);
  const profile={sbId:"12345678"};
  const find=()=>db.findUserBySbId(profile.sbId,{forLogin:true});
  await db.local.write(s=>{s.users={a:{id:"b",profile}};});
  assert.equal(await find(),null);
  await db.local.write(s=>{s.users={a:{id:"a",profile},b:{id:"b",profile}};});
  assert.equal(await find(),null);
  await db.local.write(s=>{delete s.users.b;});
  assert.equal((await find()).id,"a");
});

for (const mode of ["grouped","serial"]) {
  test(mode + " learning, calendar and push decisions keep order, skip no-ops and survive reopen", async t => {
    const {db, save, read} = await fixture(t, mode);
    const learn = () => db.mutateLearning("a", "math", null, state => ({state}));
    const noChange = () => db.mutateLearning("a", "math", null, () => null);
    await noChange();
    await db.changePushDevice("p", () => null);
    assert.equal(save.mock.callCount(), 0);
    const changes = () => Promise.all([
      learn(), db.changeCalendarRefresh("math", prev => ({n:(prev?.n || 0) + 1})),
      db.changePushDevice("p", () => ({id:"p"})), learn(), noChange()
    ]);
    const results = await changes();
    assert.equal(results[0].state.version, 1);
    assert.equal(results[3].state.version, 2);
    assert.equal(save.mock.callCount(), mode === "grouped" ? 1 : 4);
    const disk = await read();
    assert.equal(disk.learningStates['["a","math"]'].version, 2);
    assert.equal(disk.pushDevices.p.id, "p");
    assert.equal(disk.calendarRefresh.math.n, 1);
    if (mode === "grouped") {
      save.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
      await assert.rejects(changes(), /disk full/);
      assert.deepEqual(await read(), disk);
      await changes();
      assert.equal((await read()).learningStates['["a","math"]'].version, 4);
    }
  });
}

test("replaying release marks never overwrites a restore or saves the same value twice", async t => {
  const {db, save, read} = await fixture(t);
  await Promise.all([db.setReleaseAcceptance("r", false), db.setReleaseHidden("h", false),
    db.acceptedReleaseRevisions(["r"]), db.hiddenReleaseIds(["h"]), db.putAcademicCalendar("term", {items:[1]})]);
  assert.equal(save.mock.callCount(), 1);
  await db.setReleaseHidden("h", false);
  await db.setReleaseAcceptance("r", false);
  await db.deleteAuthCode("absent@example.test", "login");
  assert.equal(save.mock.callCount(), 1);
  assert.deepEqual(await db.hiddenReleaseIds(["h"]), []);
  assert.deepEqual(await db.acceptedReleaseRevisions(["r"]), []);
  const state = await read();
  assert.equal(state.releaseVisibility.h, false);
  assert.deepEqual(state.academicCalendars.term.items, [1]);
});

test("account creation and settings cannot overwrite a different identity or a displaced profile", async t => {
  const {db, read} = await fixture(t);
  const user = {id:"a", email:"a@example.test", name:"First"};
  await db.createUser(user);
  await assert.rejects(db.createUser({...user, email:"b@example.test"}), {statusCode:409});
  await assert.rejects(db.updateUser("a", {id:"different"}), {statusCode:409});
  assert.equal((await read()).users.a.id, "a");
  await db.local.write(s => { s.users.a.id = "other"; });
  await assert.rejects(db.updatePassword("a", "", "changed"), {statusCode:409});
  assert.equal(await db.updateUser("a", {name:"overwritten"}), null);
  assert.equal((await read()).users.a.name, "First");
});

test("a document in the wrong storage slot cannot be listed or edited as the expected document", async t => {
  const {db, save, read} = await fixture(t);
  await db.local.write(s => { s.documents.a = {id:"b",userId:"a",courseId:"math",text:"other"}; });
  assert.deepEqual(await db.listDocuments("a","math"), []);
  assert.equal(await db.updateDocument("a","math","a",{text:"wrong"}),null);
  assert.equal(save.mock.callCount(),1);
  assert.equal((await read()).documents.a.text,"other");
});

test("conversation cleanup cannot remove a material reused by the next queued writer", async t => {
  const {db,read} = await fixture(t);
  const conv = await db.createConversation("a","math","old");
  await db.local.write(s => { s.messages.m = {id:"m",userId:"a",courseId:"math",conversationId:conv.id}; });
  const args = ["a","math","CHAT#m"];
  await db.writeMaterial(...args,{text:"old"});
  const files = require("../lib/material-files");
  const removal = t.mock.method(files,"remove");
  await Promise.all([db.deleteConversation("a","math",conv.id), db.writeMaterial(...args,{text:"new"})]);
  assert.equal(removal.mock.callCount(),0);
  db.local.state = null;
  assert.deepEqual(await db.readMaterial(...args),{text:"new"});
  assert.equal((await read()).messages.m, undefined);
});

test("a failed ordered billing save does not undo adjacent activity or acknowledge an AI write early", async t => {
  const {db,save,read} = await fixture(t);
  await db.createUser({id:"a",email:"a@example.test"});
  const original = LocalStore.prototype.save.bind(db.local);
  const order = [];
  save.mock.mockImplementationOnce(async s=>{order.push("start");await original(s);});
  // Use the real implementation after this controlled failure. Do not retry billing.
  save.mock.mockImplementationOnce(async ()=>{order.push("failed");throw Error("billing failure");},2);
  const answers = await Promise.allSettled([
    db.setReleaseAcceptance("a",true),
    db.changeBilling("a",()=>({userId:"a",mode:"test"})),
    db.putAiCost({id:"pending",startedAt:"2026-12-21T00:00:00Z",status:"pending"}),
    db.setReleaseHidden("a",true)
  ]);
  assert.deepEqual(answers.map(v=>v.status),["fulfilled","rejected","fulfilled","fulfilled"]);
  assert.match(answers[1].reason.message,/billing failure/);
  const disk=await read();
  assert.equal(disk.billing,undefined);
  assert.equal(disk.aiCosts["2026-12-21"].pending.status,"pending");
  assert.ok(disk.releaseVisibility.a && disk.releaseAcceptance.a);
  assert.deepEqual(order,["start","failed"]);
});

test("a failed ZIP import cannot publish partial course records or originals", async t => {
  const {db,course,save,read} = await fixture(t);
  const docs = ["a1","a2"].map(id => ({id, userId:"a", courseId:"math", title:id, text:"test", archiveName:"test.zip"}));
  const options = {courseGuard:course, materials:[{id:"DOCFILE#a1#FIGURES",value:{figures:[]}}]};
  await assert.rejects(db.createDocuments([docs[0], {...docs[1],userId:"b"}],options), e=>e.statusCode===404);
  save.mock.mockImplementationOnce(async()=>{throw Error("simulated write failure");});
  await assert.rejects(db.createDocuments(docs,options),/simulated/);
  const state = await read();
  assert.deepEqual(Object.keys(state.documents),[]);
  assert.deepEqual(Object.keys(state.materials || {}),[]);
  await db.createDocument(docs[1],{courseGuard:course});
  await assert.rejects(db.createDocuments(docs,options),e=>e.statusCode===409);
  assert.deepEqual(Object.keys((await read()).documents),["a2"]);
});
