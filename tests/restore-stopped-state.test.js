"use strict";
// These fixtures always use a fresh local directory. No server, provider or
// account credentials are required. The second reader may be a Git archive.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { backupRelease, verifyReleaseCopy, verifyFrozen } = require("../scripts/release-backup");
const { verifyBootstrap } = require("../scripts/verify-study-bootstrap");
const { restore, layout, verify } = require("../lib/local-backup");
const { StudyBridgeDatabase } = require("../lib/database");
const previous = "1".repeat(40), target = "2".repeat(40);

async function audit(reader, file, users, expected, count) {
  const DB = require(path.join(reader, "lib/database")).StudyBridgeDatabase;
  const { messagePage } = require(path.join(reader, "lib/message-history"));
  const db = new DB();
  db.dynamo = null;
  db.local.file = file;
  for (const user of users) {
    const course = "c_" + user, other = users.find(id => id !== user);
    assert.equal((await db.getUser(user)).membershipTier, user === "first" ? "plus" : "standard");
    assert.equal((await db.getDocumentHeader(user, course, "doc_" + user)).id, "doc_" + user);
    assert.equal(await db.getDocumentHeader(other, course, "doc_" + user), null);
    assert.equal((await db.getOfficeProject(user, "report_" + user)).version, 3);
    assert.equal(await db.getOfficeProject(other, "report_" + user), null);
    assert.equal(String(await db.readCreativeFile(user,"job_"+user,"out")), "content-"+user);
    assert.equal(await db.readCreativeFile(other,"job_"+user,"out"), null);
    assert.deepEqual(await db.readMaterial(user, course, "CHAT#same"), [{ text: user }]);
    assert.equal((await db.listMessages(other, course, Infinity, "default")).length, 0);
    const full = await db.listMessages(user, course, Infinity, "default");
    assert.equal(full.length, count);
    const first = await messagePage(db,user,course,"default");
    const second = await messagePage(db,user,course,"default",first.nextBefore);
    const third = await messagePage(db,user,course,"default",second.nextBefore);
    assert.equal(third.nextBefore,null);
    assert.deepEqual([...third.messages,...second.messages,...first.messages],full);
    assert.ok(full.every(item => item.userId === user && item.content.startsWith(user + "-")));
    await assert.rejects(messagePage(db,other,course,"default",first.nextBefore), {statusCode:409});
  }
  assert.deepEqual(JSON.parse(await fs.readFile(file)), expected);
}

test("a stopped release restores the full working set and retains later writes across readers", async t => {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "sb-recovery-")));
  t.after(() => fs.rm(parent,{recursive:true,force:true}));
  const root = path.join(parent,"source"), file = path.join(root,"data","db.json");
  const db = new StudyBridgeDatabase();
  db.local.file = file;
  db.dynamo = null;
  const users = ["first","second"];
  const append = (state,user,i) => {
    const id = user+"-"+i;
    state.messages[id] = {id,userId:user,courseId:"c_"+user,conversationId:"default",
      role:"user",content:id,createdAt:"2026-01-01T12:00:00.000Z"};
  };
  await db.local.write(state=>{
    state.officeProjects = {};
    state.aiCosts = {day1:{},day2:{}};
    for (const user of users) {
      const course = "c_"+user, id = "doc_"+user;
      state.users[user] = {id:user,membershipTier:user==="first"?"plus":"standard"};
      state.courses[course] = {id:course,userId:user,name:"Course"};
      state.documents[id] = {id,userId:user,courseId:course,title:"Note",text:"note-"+user};
      state.officeProjects["report_"+user] = {id:"report_"+user,userId:user,version:3,model:{text:user}};
      state.aiCosts.day1[user] = {userId:user,operationId:"op-"+user,status:"calculated",amountMicros:4};
      for(let i=0;i<161;i++) append(state,user,i);
    }
  });
  await fs.writeFile(path.join(root,".env"),"FIXTURE=test-only\n",{mode:0o600});
  for(const user of users){
    await db.writeMaterial(user,"c_"+user,"CHAT#same",[{text:user}]);
    const data = Buffer.from("content-"+user);
    await db.saveCreativeFile(user,"job_"+user,"out",data);
    await db.saveCreativeJob({id:"job_"+user,userId:user,status:"ready",files:[{id:"out",size:data.length}]});
  }
  const task = randomUUID(), dir = path.join(root,"data","class-note-imports",task);
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,"source"),"source");
  await fs.writeFile(path.join(dir,"status.json"), JSON.stringify({id:task,owner:"first",state:"working",updated:1,name:"input.docx",size:6}));
  const saved = [];
  for (let batch=0;batch<2;batch++) {
    const snapshot = path.join(parent,"snapshot-"+batch);
    const expected = JSON.parse(await fs.readFile(file));
    const m = await backupRelease({root,directory:snapshot,previousCommit:previous,targetCommit:target,env:{LOCAL_DB_FILE:file}});
    await verifyBootstrap(file,snapshot,previous,target);
    const trial = await fs.mkdtemp(path.join(parent,"trial-"));
    await verifyReleaseCopy(snapshot,trial,m,root);
    const output = path.join(parent,"restored-"+batch);
    const summary = await restore(snapshot,output);
    assert.equal(summary.jobs,1);
    const recovered = layout(output);
    const job = JSON.parse(await fs.readFile(path.join(recovered.imports,task,"status.json")));
    assert.equal(job.owner,"first");
    assert.equal(job.state,"queued");
    await assert.rejects(restore(snapshot,output),{code:"EEXIST"});
    await assert.rejects(fs.stat(path.join(output,".env")),{code:"ENOENT"});
    for(const reader of new Set([path.resolve(__dirname,".."),process.env.STUDY_ROLLBACK_ROOT].filter(Boolean))) {
      await audit(reader,recovered.db,users,expected,161+batch);
    }
    saved.push({snapshot,expected});
    if (!batch) {
      await db.local.write(state=>{
        for(const user of users) {
          append(state,user,161);
          state.aiCosts.day2[user]={userId:user,operationId:"next-"+user,status:"calculated",amountMicros:6};
        }
      });
      await assert.rejects(verifyBootstrap(file,snapshot,previous,target),/Database changed/);
      await assert.rejects(verifyFrozen(root,m),/Frozen snapshot mismatch/);
    }
  }
  for(const row of saved) assert.deepEqual((await verify(row.snapshot)).state,row.expected);
  assert.deepEqual(JSON.parse(await fs.readFile(file)),saved[1].expected);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,"status.json"))).state,"working");
});

test("a stopped snapshot cannot certify a late job or an outstanding reservation", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"sb-stopped-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file = path.join(root, "db.json");
  const hold = {holds:{id:{amount:2000,until:Date.now()+60000}}};
  for (const extra of [
    {studyJobs:{late:{status:"running"}}},
    {aiCosts:{day:{op:{status:"pending"}}}},
    {aiCostControl:{guard:hold}},
    {aiUsage:{owner:{periods:{one:hold}}}}
  ]) {
    const state = {users:{},courses:{},messages:{},documents:{},...extra};
    await fs.writeFile(file,JSON.stringify(state));
    const m = {mode:"local",databaseFile:file,materialFiles:[],creativeInventory:[],importInventory:[],
      files:[{sha256:require("node:crypto").createHash("sha256").update(JSON.stringify(state)).digest("hex")}]};
    await assert.rejects(verifyFrozen(root,m));
  }
});

for (const fault of ["none", "settings drift", "corrupt backup", "late task", "wrong release", "unconfirmed change"]) {
  test("recovery preserves newer data and checks configuration before replacement: " + fault, async t => {
    const {prepareRecovery} = require("../scripts/release-backup");
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "sb-config-"));
    t.after(() => fs.rm(base, {recursive:true,force:true}));
    const root = path.join(base,"app"), directory = path.join(base,"copy");
    await fs.mkdir(root);
    const file = path.join(root,"db.json"), config = path.join(root,".env");
    const state = {users:{}, courses:{}, messages:{}, documents:{}};
    await fs.writeFile(file, JSON.stringify(state));
    await fs.writeFile(config,"MOCK=before");
    await backupRelease({root,directory,previousCommit:previous,targetCommit:target,env:{LOCAL_DB_FILE:file}});
    const applied = "MOCK=applied";
    const digest = require("node:crypto").createHash("sha256").update(applied).digest("hex");
    const current = fault === "settings drift" ? "MOCK=other" : applied;
    await fs.writeFile(config,current);
    state.messages.new = {content:"keep me"};
    if (fault === "late task") state.studyJobs = {j:{status:"queued"}};
    if (fault === "corrupt backup") await fs.writeFile(path.join(directory,"environment.env"),"MOCK=damaged");
    await fs.writeFile(file,JSON.stringify(state));
    const check = () => prepareRecovery(root,directory,previous,fault === "wrong release" ? previous : target,
      fault === "unconfirmed change" ? null : digest);
    if (fault === "none") await check();
    else await assert.rejects(check());
    assert.equal(await fs.readFile(config, "utf8"), fault === "none" ? "MOCK=before" : current);
    assert.deepEqual(JSON.parse(await fs.readFile(file)),state);
  });
}
