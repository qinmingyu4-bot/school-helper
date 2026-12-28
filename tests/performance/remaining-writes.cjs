"use strict";
// Run this exact file against both trees, selecting the source by cwd.
const assert = require("node:assert/strict");
const path = require("node:path"), os = require("node:os"), fs = require("node:fs/promises");
const { StudyBridgeDatabase } = require(path.resolve("lib/database"));
const { LocalStore } = require(path.resolve("lib/local-store"));
const { AsyncLocalStorage } = require("node:async_hooks");
const trace = require(path.resolve("lib/request-trace"));
const p95 = a => +a.sort((x,y)=>x-y)[Math.ceil(.95*a.length)-1].toFixed(3);
async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-queue-paths-"));
  const db = new StudyBridgeDatabase(), context = new AsyncLocalStorage();
  const storage = trace.storage;
  try {
    assert.equal(db.dynamo, null);
    db.local.file = path.join(dir, "local.json");
    const course = await db.createCourse({id:"math",userId:"a",name:"Math"});
    await db.local.write(s=>{
      s.messages = Object.fromEntries(Array.from({length:4096},(_,i)=>["m"+i,{id:"m"+i,content:"a".repeat(1024)}]));
    });
    const save = db.local.save.bind(db.local);
    let saves,bytes;
    db.local.save = async next => {
      await save(next);
      saves++;
      bytes += (await fs.stat(db.local.file)).size;
    };
    trace.storage = (work,queuedAt,kind)=>{
      if(queuedAt!==undefined && context.getStore()) context.getStore().wait += performance.now()-queuedAt;
      return storage(work,queuedAt,kind);
    };
    const results = {};
    async function measure(name,write) {
      saves = bytes = 0;
      const total = [], queue = [];
      for (let k=0;k<32;k+=8) {
        await Promise.all(Array.from({length:8},(_,i)=>context.run({wait:0},async()=>{
          const started = performance.now();
          await write(k+i);
          total.push(performance.now()-started);
          queue.push(context.getStore().wait);
        })));
      }
      results[name]={saves,bytes,queueP95:p95(queue),totalP95:p95(total)};
    }
    await measure("notes",i=>db.createDocument({id:"n"+i,userId:"a",courseId:"math",text:"note"+i},{courseGuard:course}));
    await measure("chat",i=>db.createConversation("a","math","topic"+i,{courseGuard:course}));
    await measure("office",i=>db.saveOfficeProject({id:"p"+i,userId:"a",content:"sample"}));
    await measure("unchanged",()=>db.setCourseArchived("a","math",false));
    await measure("barrier",()=>db.local.write(s=>{s.counter=(s.counter||0)+1;}));
    const state = await new LocalStore(db.local.file).load();
    assert.equal(state.counter,32);
    assert.equal(Object.keys(state.messages).length,4096);
    assert.equal(Object.keys(state.conversations).length,32);
    for(let i=0;i<32;i++) {
      assert.equal(state.documents["n"+i].text,"note"+i);
      assert.equal(state.officeProjects["p"+i].userId,"a");
    }
    assert.deepEqual(state.courses.math,course);
    console.log(JSON.stringify(results));
  } finally {
    trace.storage=storage;
    await fs.rm(dir,{force:true,recursive:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
