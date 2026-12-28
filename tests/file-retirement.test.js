"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const files = require("../lib/material-files");
const job = { userId:"a", id:"one", status:"ready", files:[{ id:"f", size:3 }] };
const bytes = Buffer.from("old");

async function fixture(t, mode = "grouped") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-retire-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir, "data.json");
  const open = () => {
    const db = new StudyBridgeDatabase();
    db.dynamo = null;
    db.local = new LocalStore(file,{writeMode:mode});
    return db;
  };
  const db = open();
  await db.local.write(s=>{s.users.a={id:"a"};});
  await db.saveCreativeFile("a","one","f",bytes);
  await db.saveCreativeJob(job);
  await db.writeMaterial("a","_creative","one#legacy",{base64:bytes.toString("base64")});
  return {db,file,open};
}
for (const mode of ["grouped","serial"]) {
  test(mode + " creative deletion cannot unlink a live file when metadata commit fails", async t=>{
    const {db,open}=await fixture(t,mode);
    t.mock.method(db.local,"save",async()=>{throw Error("disk full");});
    await assert.rejects(db.deleteCreativeJob("a","one"),/disk full/);
    const fresh=open();
    assert.deepEqual(await fresh.getCreativeJob("a","one"),job);
    assert.deepEqual(await fresh.readCreativeFile("a","one","f"),bytes);
    assert.deepEqual(await fresh.readCreativeFile("a","one","legacy"),bytes);
  });
  test(mode + " concurrent creative deletes keep the other owner and other jobs and save once", async t=>{
    const {db,open}=await fixture(t,mode);
    for(const [u,id] of [["b","one"],["a","one2"]]) await db.saveCreativeFile(u,id,"f",bytes);
    const save=t.mock.method(db.local,"save");
    await Promise.all([db.deleteCreativeJob("b","one"),db.deleteCreativeJob("a","one"),db.deleteCreativeJob("a","one")]);
    assert.equal(save.mock.callCount(),1);
    const fresh=open();
    assert.equal(await fresh.getCreativeJob("a","one"),null);
    for(const f of ["f","legacy"]) assert.equal(await fresh.readCreativeFile("a","one",f),null);
    assert.deepEqual(await fresh.readCreativeFile("b","one","f"),bytes);
    assert.deepEqual(await fresh.readCreativeFile("a","one2","f"),bytes);
  });
  test(mode + " process death before and after detach leaves either usable files or recoverable cleanup",async t=>{
    for (const after of [false,true]) {
      const {file,open}=await fixture(t,mode);
      const child=spawnSync(process.execPath,["-e",`
        const db = new (require("./lib/database").StudyBridgeDatabase)();
        const fs = require("node:fs/promises"), rename=fs.rename;
        fs.rename=async (...args)=>{ if(${after})await rename(...args);process.kill(process.pid,"SIGKILL"); };
        db.deleteCreativeJob("a","one");
      `],{cwd:path.resolve(__dirname,".."),env:{LOCAL_DB_WRITE_MODE:mode,STUDYBRIDGE_DB:"local",LOCAL_DB_FILE:file},timeout:8000});
      assert.equal(child.signal,"SIGKILL");
      const fresh=open();
      assert.equal(!!await fresh.getCreativeJob("a","one"),!after);
      assert.deepEqual(await fresh.readCreativeFile("a","one","f"),bytes);
      await fresh.resumeFileCleanup();
      await fresh.resumeFileCleanup();
      assert.deepEqual(await fresh.readCreativeFile("a","one","f"),after?null:bytes);
      assert.deepEqual(await fresh.readCreativeFile("a","one","legacy"),after?null:bytes);
      await fresh.local.write(s=>{s.other=1;});
      assert.equal((await open().local.load()).pendingFileDeletes,undefined);
    }
  });
}
test("failed unlink retries on reopen without touching material uploaded again", async t=>{
  const {db,open}=await fixture(t);
  await db.writeMaterial("a","math","x",bytes);
  await db.writeMaterial("a","math","y",bytes);
  const remove=t.mock.method(files,"remove",async()=>{throw Error("temporary I/O");});
  await assert.rejects(db.deleteMaterials("a","math"),/temporary I\/O/);
  remove.mock.restore();
  const fresh=open();
  await fresh.writeMaterial("a","math","x",{text:"new"});
  await fresh.resumeFileCleanup();
  assert.deepEqual(await fresh.readMaterial("a","math","x"),{text:"new"});
  const left=await fs.readdir(files.root(db.local.file),{recursive:true});
  assert.ok(!left.some(x=>x.includes(files.hash("y"))));
});
test("recovery rejects redirected creative directories without deleting unrelated files", async t=>{
  const {db,file,open}=await fixture(t);
  const owner=path.dirname(db.creativeFileDirectory("a","one"));
  const moved=path.join(path.dirname(file),"elsewhere");
  await fs.rename(owner,moved);
  await fs.symlink(moved,owner);
  await assert.rejects(db.deleteCreativeJob("a","one"));
  await assert.rejects(open().resumeFileCleanup());
  assert.deepEqual(await fs.readFile(path.join(moved,"one","f")),bytes);
  await fs.unlink(owner);await fs.rename(moved,owner);
  await open().resumeFileCleanup();
  assert.equal(await open().readCreativeFile("a","one","f"),null);
});
test("identical usage and creative retries skip saves, retaining ordered changes and owner checks",async t=>{
  const {db,open}=await fixture(t);
  await db.changeAiUsage("a",()=>({count:0}));
  const save=t.mock.method(db.local,"save");
  await Promise.all([db.changeAiUsage("a",v=>v),db.saveCreativeJob(job),
    db.changeAiUsage("a",v=>{v.count++;return v;}),db.changeAiUsage("a",v=>v)]);
  assert.equal(save.mock.callCount(),1);
  assert.deepEqual(await open().getAiUsage("a"),{count:1});
  await db.local.write(s=>{s.users.a.id="b";});
  await assert.rejects(db.changeAiUsage("a",v=>v),e=>e.statusCode===401);
});
test("identical material saves verify stored bytes, repair damage and reject stale sources",async t=>{
  const {db,open}=await fixture(t);
  const v={hello:"test"};
  await db.writeMaterial("a","math","x",v);
  const save=t.mock.method(db.local,"save");
  await Promise.all([db.writeMaterial("a","math","x",v),db.writeMaterial("a","math","x",v)]);
  assert.equal(save.mock.callCount(),0);
  await assert.rejects(db.writeMaterial("a","math","x",v,{sourceDocument:{id:"missing"}}),/Source changed/);
  const stored=(await db.local.load()).materials["a#math#x"].file;
  const dir=path.join(files.root(db.local.file),files.hash(JSON.stringify(["a","math"])),files.hash("x"));
  await fs.writeFile(path.join(dir,stored.digest+".json"),"garbage");
  await db.writeMaterial("a","math","x",v);
  assert.deepEqual(await open().readMaterial("a","math","x"),v);
  await db.local.write(s=>{s.materials["a#math#x"].userId="other";});
  await assert.rejects(db.writeMaterial("a","math","x",v));
});
test("a late creative recovery cannot resurrect a deleted job or replace newer metadata", async t=>{
  const {db,open}=await fixture(t);
  const changed={...job,status:"failed"};
  await db.saveCreativeJob({...job,updatedAt:"later"});
  await assert.rejects(db.saveCreativeJob(changed,{expected:job}),e=>e.statusCode===409);
  await db.deleteCreativeJob("a","one");
  await assert.rejects(db.saveCreativeJob(changed,{expected:job}),e=>e.statusCode===409);
  assert.equal(await open().getCreativeJob("a","one"),null);
});
test("a failed cleanup cannot race a new creative upload or retry an invalid intent",async t=>{
  const {db,open}=await fixture(t);
  const rm=t.mock.method(fs,"rm",async()=>{throw Error("busy");});
  await assert.rejects(db.deleteCreativeJob("a","one"),/busy/);
  rm.mock.restore();
  const fresh=open();
  await assert.rejects(fresh.saveCreativeFile("a","one","f",Buffer.from("new")),e=>e.statusCode===409);
  await fresh.local.write(s=>{Object.values(s.pendingFileDeletes)[0].jobId="unrelated";});
  await assert.rejects(fresh.resumeFileCleanup(),/Invalid cleanup/);
  assert.deepEqual(await fresh.readCreativeFile("a","one","f"),bytes);
});

for (const mode of ["grouped", "serial"]) {
  for (const table of ["messages", "studyJobs"]) {
    test(mode + " rejects displaced " + table + " before detaching a conversation", async t => {
      const {db, file, open} = await fixture(t, mode);
      const attachment = "CHAT#2026-12-21T00:00:00Z#other";
      const target = {id:"other", userId:"a", courseId:"math", conversationId:"default", status:"completed"};
      await db.local.write(state => {
        state.messages.other = {...target, conversationId:"keep", attachmentRef:attachment};
        state.studyJobs = {other:{...target, userId:"b"}};
        state[table].bad = target;
      });
      await db.writeMaterial("a", "math", attachment, {text:"keep"});
      const before = await fs.readFile(file);
      await assert.rejects(db.deleteConversation("a","math","default"), {statusCode:409});
      if (table === "studyJobs") await assert.rejects(db.listStudyJobs("a","math","default"), {statusCode:409});
      assert.deepEqual(await fs.readFile(file), before);
      assert.equal((await open().getStudyJob("b","math","other")).userId, "b");
      assert.deepEqual(await open().readMaterial("a","math",attachment), {text:"keep"});
    });
  }
}

for (const kind of ["message", "studyJob"]) {
  test("Dynamo rejects displaced " + kind + " before deleting conversation files", async t => {
    const {db} = await fixture(t);
    const {store, calls} = require("./helpers/community-dynamo").memoryDynamo();
    const run = store.call;
    store.call = (op, args) => run(op, op === "Query" ? {...args, Limit:1} : args);
    db.dynamo = store;
    const record = {id:"other", userId:"a", courseId:"math", conversationId:"default", createdAt:"2026-12-21", kind};
    const prefix = "COURSE#math#" + (kind === "message" ? "MSG#2026-12-21#" : "STUDYJOB#");
    await store.put("USER#a", prefix + "bad", kind, record);
    await store.put("USER#a", prefix + "other", kind, {...record, conversationId:"keep"});
    const remove = t.mock.method(db, "deleteMaterials", async () => {});
    await assert.rejects(db.deleteConversation("a","math","default"), {statusCode:409});
    assert.equal(remove.mock.callCount(), 0);
    assert.equal(calls.some(call => call.target === "DeleteItem"), false);
    assert.equal((await store.get("USER#a", prefix+"other")).conversationId, "keep");
  });
}

test("a displaced creative record blocks deletion and replay of a pending cleanup", async t => {
  const {db, open} = await fixture(t);
  await db.local.write(s => { s.creativeJobs.other = job; });
  await assert.rejects(db.deleteCreativeJob("a","one"), {statusCode:409});
  await db.local.write(s => {
    delete s.creativeJobs.one;
    require("../lib/file-cleanup").stage(s, "a", "_creative", [], "one");
  });
  const fresh = open();
  await assert.rejects(fresh.deleteCreativeFiles("a","one"), {statusCode:409});
  await assert.rejects(fresh.resumeFileCleanup(), {statusCode:409});
  assert.equal(fresh.local.writer.completedFileDeletes.size, 0);
  assert.deepEqual(await fresh.readCreativeFile("a","one","f"), bytes);
});

test("material reads, file numbering and compaction reject a displaced owner", async t => {
  const {db, file} = await fixture(t);
  const id = "CHAT#old#doc";
  await db.local.write(s => {
    s.materials.bad = {userId:"a", courseId:"math", id, value:"first"};
    s.materials["a#math#" + id] = {userId:"b", courseId:"math", id, value:"private"};
    s.materials["a#math#FILENUM#default#"] = {userId:"b", courseId:"math", id:"FILENUM#default#", starts:{old:7}, next:8};
  });
  const old = await fs.readFile(file);
  const write = t.mock.method(files, "write");
  await assert.rejects(db.readMaterial("a","math",id), /Material owner mismatch/);
  for (const group of ["old","new"]) {
    await assert.rejects(db.chatFileNumbers("a","math","default",[{id:group, files:["one"]}]), /Material owner mismatch/);
  }
  await assert.rejects(db.compactStudyMaterials(), /Material owner mismatch/);
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(await fs.readFile(file), old);
});

test("material compaction holds the writer until publication so later removal leaves no orphan", async t => {
  const {db, file, open} = await fixture(t);
  const id = "CHAT#old#doc";
  await db.local.write(s => {s.materials["a#math#"+id] = {userId:"a",courseId:"math",id,value:"keep"};});
  const original = files.write, started = Promise.withResolvers(), release = Promise.withResolvers();
  t.mock.method(files, "write", async (...args) => {
    started.resolve();
    await release.promise;
    return original(...args);
  });
  const compact = db.compactStudyMaterials();
  await started.promise;
  const ownsWriter = db.local.writing;
  const deleted = db.deleteMaterials("a","math",id+"#");
  release.resolve();
  await Promise.all([compact, deleted]);
  assert.ok(ownsWriter > 0);
  assert.equal(await open().readMaterial("a","math",id), null);
  await assert.rejects(fs.stat(path.join(files.root(file),files.hash(JSON.stringify(["a","math"])),files.hash(id))), {code:"ENOENT"});
});
