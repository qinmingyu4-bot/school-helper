"use strict";
// Run the same script from each version's working directory, using synthetic data.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { StudyBridgeDatabase } = require(path.resolve("lib/database"));
const { LocalStore } = require(path.resolve("lib/local-store"));
const trace = require(path.resolve("lib/request-trace"));
const p95 = samples => +samples.sort((a,b) => a-b)[Math.ceil(samples.length * .95)-1].toFixed(3);

async function run() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sb-ordered-"));
  const timing = new AsyncLocalStorage();
  const storage = trace.storage;
  try {
    const db = new StudyBridgeDatabase();
    assert.equal(db.dynamo, null);
    db.local = new LocalStore(path.join(tmp, "db.json"));
    await db.local.write(s => {
      s.messages = Object.fromEntries(Array.from({length:4096}, (_,i)=>["m"+i,{id:"m"+i,content:"a".repeat(1024)}]));
      s.users.a = {id:"a",email:"a@example.test",passwordVersion:0};
      s.courses.c = {id:"c",userId:"a"};
      for (let i=0; i<32; i++) s.documents["d"+i] = {userId:"a",id:"d"+i,courseId:"c",text:"old"};
      s.releaseVisibility = {reviewed:false};
    });
    await db.createCommunityPost({id:"p",userId:"a",topic:"test"});
    const save = db.local.save.bind(db.local);
    let saves, bytes;
    db.local.save = async next => { await save(next); saves++; bytes += (await fs.stat(db.local.file)).size; };
    trace.storage = (work,queuedAt,kind) => {
      if (queuedAt !== undefined && timing.getStore()) timing.getStore().wait += performance.now() - queuedAt;
      return storage(work,queuedAt,kind);
    };
    const report = {};
    async function measure(name, fn) {
      const latency = [], wait = [];
      saves = bytes = 0;
      for (let i=0; i<32; i+=8) {
        await Promise.all(Array.from({length:8}, (_,j) => timing.run({wait:0}, async () => {
          const start = performance.now();
          await fn(i+j);
          wait.push(timing.getStore().wait);
          latency.push(performance.now()-start);
        })));
      }
      report[name] = {saves,bytes,waitP95:p95(wait),totalP95:p95(latency)};
    }
    await measure("reply",i=>db.createCommunityReply({id:"r"+i,postId:"p",content:"reply"+i,userId:"b"}));
    const read = db.local.read.bind(db.local);
    let calls=0;
    db.local.read = selector => { calls++; return read(selector); };
    const page = await db.listCommunityNotifications("a");
    assert.equal(page.notifications.length,30);
    const noticeReads = calls;
    db.local.read = read;
    await measure("notice",i=>db.readCommunityNotification("a","r"+i));
    await measure("repeat",i=>db.readCommunityNotification("a","r"+i));
    await measure("document",i=>db.updateDocument("a","c","d"+i,{text:"new"+i}));
    await measure("mark",()=>db.setReleaseHidden("reviewed",false));
    await measure("account",i=>db.updateUser("a",{name:"student"+i}));
    await measure("billing",()=>db.changeBilling("a",prev=>({mode:"test",userId:"a",count:(prev?.count||0)+1})));
    await measure("ai",i=>db.putAiCost({id:"synthetic"+i,startedAt:"2026-12-21T00:00:00Z",status:"pending"}));
    const job = {id:"creative",userId:"a",status:"ready",files:[]};
    await db.saveCreativeJob(job);
    await db.changeAiUsage("a",()=>({count:0}));
    const material = {body:"x".repeat(8192)};
    await db.writeMaterial("a","c","m",material);
    await measure("creativeRetry",()=>db.saveCreativeJob(job));
    await measure("usageRetry",()=>db.changeAiUsage("a",v=>v));
    await measure("materialRetry",()=>db.writeMaterial("a","c","m",material));
    await measure("usageChange",()=>db.changeAiUsage("a",v=>({count:v.count+1})));
    await measure("materialChange",i=>db.writeMaterial("a","c","m",{i}));
    const disk = await new LocalStore(db.local.file,{writeMode:"serial"}).load();
    for (let i=0; i<32; i++) {
      assert.equal(disk.communityReplies["r"+i].content,"reply"+i);
      assert.equal(disk.communityNotifications["r"+i].read,true);
      assert.equal(disk.documents["d"+i].text,"new"+i);
      assert.equal(disk.aiCosts["2026-12-21"]["synthetic"+i].status,"pending");
    }
    assert.deepEqual(disk.creativeJobs.creative,job);
    assert.equal(disk.aiUsage.a.count,32);
    db.local.state = null;
    assert.deepEqual(await db.readMaterial("a","c","m"),{i:31});
    assert.equal(disk.billing.a.count,32);
    assert.equal(disk.users.a.name,"student31");
    assert.equal(disk.releaseVisibility.reviewed,false);
    assert.equal(Object.keys(disk.messages).length,4096);
    console.log(JSON.stringify({noticeReads,report}));
  } finally {
    trace.storage = storage;
    await fs.rm(tmp,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
