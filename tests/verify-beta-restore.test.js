"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {randomUUID, createHash} = require("node:crypto");
const {dailySnapshot, restore, verify} = require("../lib/local-backup");
const {verifyBetaRestore} = require("../lib/verify-beta-restore");
const {write} = require("../lib/material-files");

async function fixture(t, prepare = async () => {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "beta-copy-"));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const file = path.join(dir, "beta.json"), backup = path.join(dir,"private","cut.json");
  const state = {users:{u:{id:"u"}}, courses:{}, documents:{}, messages:{}};
  await prepare(state, dir, file);
  await fs.writeFile(file, JSON.stringify(state));
  await dailySnapshot({local:{file, read:async f => f(state)}}, backup);
  const source = await verify(backup, true), target = path.join(dir,"new");
  await restore(backup, target, true);
  const check = () => verifyBetaRestore(source, target);
  return {check,target,source,file};
}

test("a restored beta may legitimately have no payments or open imports", async t => {
  const {check} = await fixture(t);
  assert.deepEqual(await check(), {
    users:true, courses:false, messages:false, notes:false, attachments:false, materials:false,
    creative:false, imports:false, usage:false, membership:false, billing:false
  });
});

test("read restored data twice, reject any payload substitution and changed import ownership", async t => {
  const job = randomUUID();
  const {check,target,source,file} = await fixture(t, async (s,dir,file) => {
    s.users.u.membershipTier = "plus";
    s.aiUsage = {u:{periods:{a:{used:5,holds:{h:{amount:1}}}}}};
    s.billing = {u:{mode:"test"}};
    s.courses.c = {id:"c", userId:"u"};
    const owner = {userId:"u",courseId:"c"};
    s.documents.d = {...owner,id:"d",blankNote:true};
    s.courseNotes = {n:{...owner,documentId:"d",page:1,items:[]}};
    s.messages.m = {...owner,id:"m",attachmentRef:"f"};
    const ref = await write(file, "u", "c", "f", [{text:"test"}]);
    s.materials = {"u#c#f":{...owner,id:"f",file:ref}};
    const creative = path.join(dir,"creative-files",createHash("sha256").update("u").digest("hex"),"j");
    await fs.mkdir(creative,{recursive:true});
    await fs.writeFile(path.join(creative,"output"),"abc");
    s.creativeJobs = {j:{id:"j",status:"ready",userId:"u",files:[{id:"output",size:3}]}};
    const q = path.join(dir,"class-note-imports",job);
    await fs.mkdir(q,{recursive:true});
    await fs.writeFile(path.join(q,"source"),"xyz");
    await fs.writeFile(path.join(q,"status.json"),JSON.stringify({id:job,name:"a.docx",owner:"u",updated:1,state:"working",size:3}));
  });
  assert.ok(Object.values(await check()).every(x => x === true));
  await fs.writeFile(file, "later live data");
  assert.ok(Object.values(await check()).every(x => x === true));
  const reject = () => assert.rejects(check(), {message:"Beta restore verification failed."});
  for (const name of ["database.json","material-files/"+source.entries.materialFiles[0].name,
    "creative-files/"+source.entries.creativeInventory[0].name,"class-note-imports/"+job+"/source"]) {
    const p = path.join(target,name), data = await fs.readFile(p);
    await fs.writeFile(p,Buffer.alloc(data.length));
    await reject();
    await fs.writeFile(p,data);
  }
  const status = path.join(target,"class-note-imports",job,"status.json");
  const restored = JSON.parse(await fs.readFile(status));
  for (const patch of [{owner:"other"},{state:"working"},{updated:1},{filed:true}]) {
    await fs.writeFile(status,JSON.stringify({...restored,...patch}));
    await reject();
  }
  await fs.writeFile(status,JSON.stringify(restored));
  const rogue = path.join(target,"rogue");
  await fs.symlink(file,rogue);
  await reject();
  await fs.unlink(rogue);
  await fs.link(path.join(target,"database.json"),path.join(path.dirname(file),"alias"));
  await reject();
});

test("fail closed on cross-owner messages, orphan attachments and corrupt quota amounts", async t => {
  for (const patch of [
    {messages:{m:{userId:"u",courseId:"other",id:"m"}}},
    {messages:{m:{userId:"u",courseId:"general",id:"m",attachmentRef:"missing"}}},
    {aiUsage:{u:{periods:{a:{used:-1}}}}}
  ]) {
    const {check} = await fixture(t, s => Object.assign(s,patch));
    await assert.rejects(check(), {message:"Beta restore verification failed."});
  }
});

test("the real attachment counter is metadata, never a replacement for attachment bytes", async t => {
  const {StudyBridgeDatabase} = require("../lib/database");
  async function populate(s, dir, file) {
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local.file = file;
    await db.chatFileNumbers("u","general","with #",[{id:"group",files:[{},{}]}]);
    s.materials = (await db.local.load()).materials;
  }
  const good = await fixture(t,populate);
  await good.check();
  const broken = await fixture(t, async (...args) => {
    await populate(...args);
    Object.values(args[0].materials)[0].next = 0;
  });
  await assert.rejects(broken.check());
  const missing = await fixture(t, async s => {
    s.documents.d = {id:"d",userId:"u",courseId:"general",figureCount:1};
  });
  await assert.rejects(missing.check());
});

test("private restore rejects invalid seed markers, cross-course samples and orphan jobs", async t=>{
  for(const patch of [{sampleCourseSeeds:{missing:true}},{sampleCourseSeeds:{u:"false"}},
    {courses:{c:{id:"c",userId:"u",sampleDocumentIds:["d"]}},documents:{d:{id:"d",userId:"u",courseId:"general"}}},
    {studyJobs:{j:{id:"j",userId:"other",courseId:"general"}}}]) {
    const {check}=await fixture(t,s=>Object.assign(s,patch));
    await assert.rejects(check(),{message:"Beta restore verification failed."});
  }
  const {check}=await fixture(t,s=>Object.assign(s,{sampleCourseSeeds:{u:true},courses:{c:{id:"c",userId:"u",sampleDocumentIds:["deleted"]}}}));
  await check();
});
