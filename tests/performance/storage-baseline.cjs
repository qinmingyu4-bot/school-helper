"use strict";
// Run as a separate process. Synthetic data only, never point this at a live store.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { performance } = require("node:perf_hooks");
const flows = process.argv[2] === "--flows";
const segments = process.argv[2] === "--segments";
if (require.main !== module || process.argv.length !== (flows || segments ? 3 : 2)) throw Error("Use no arguments, --flows or --segments");
const offline = () => { throw Error("External traffic prohibited"); };
global.fetch = require("node:net").Socket.prototype.connect = offline;
const { StudyBridgeDatabase } = require("../../lib/database");
const { LocalStore } = require("../../lib/local-store");
const { DynamoStore } = require("../../lib/aws-dynamodb");

function local(file) {
  return Object.assign(Object.create(StudyBridgeDatabase.prototype), { mode: "local", local: new LocalStore(file), dynamo: null });
}
function stats(times) {
  const sorted = [...times].sort((a,b) => a-b);
  const pick = q => +sorted[Math.ceil(q * sorted.length) - 1].toFixed(3);
  return { n: sorted.length, p50: pick(.5), p95: pick(.95) };
}

async function writes(file, bytes) {
  const store = new LocalStore(file);
  await store.write(s => { s.padding = "x".repeat(bytes); s.count = 0; });
  // Measure the same save operation, including serialization, write and rename.
  // A marker chained to the preceding write approximates the start of this turn.
  const save = store.save.bind(store);
  const saves = [];
  store.save = async draft => {
    const start = performance.now();
    await save(draft);
    saves.push(performance.now() - start);
  };
  const batches = { 1: [], 8: [] };
  let expected = 0;
  async function batch(n) {
    const before = saves.length;
    const results = await Promise.all(Array.from({length:n}, async () => {
      const start = performance.now();
      let wait;
      store.pending.then(() => { wait = performance.now() - start; });
      const count = await store.write(s => ++s.count);
      return { wait, total: performance.now() - start, count };
    }));
    assert.equal(saves.length - before, n);
    for (const r of results) {
      assert.equal(r.count, ++expected);
      assert.ok(r.wait >= 0 && r.wait <= r.total);
    }
    return results.map((r,i) => ({...r, save:saves[before+i]}));
  }
  await batch(2);
  for (let i=0; i<6; i++) {
    for (const width of (i%2 ? [1,8] : [8,1])) {
      for (let group=0; group<(width===1 ? 8 : 1); group++) batches[width].push(...await batch(width));
    }
  }
  const restored = await new LocalStore(file).load();
  assert.equal(restored.count, expected);
  assert.equal(restored.padding.length, bytes);
  const size = (await fs.stat(file)).size;
  return [1,8].map(width => ({ size, width, restored:expected,
    wait:stats(batches[width].map(x=>x.wait)), save:stats(batches[width].map(x=>x.save)), total:stats(batches[width].map(x=>x.total)) }));
}

function message(i,userId="a",conversationId="target") {
  return {id:"m"+i, userId, courseId:"c", conversationId, content:"x".repeat(100), createdAt:new Date(1700000000000+i).toISOString()};
}
async function reads(file, extra, user, conversation) {
  const db = local(file);
  const rows = Array.from({length:80},(_,i)=>message(i));
  for (let i=80; i<extra+80; i++) rows.push(message(i,user,conversation));
  await db.local.write(state=>{ for (const m of rows) state.messages[m.id] = m; });
  const expected = rows.filter(m=>m.userId==="a" && m.conversationId==="target").slice(-80).map(m=>m.id);
  const times = [];
  for (let i=-10; i<100; i++) {
    const start = performance.now();
    const items = await db.listMessages("a","c",80,"target");
    const ms = performance.now()-start;
    assert.deepEqual(items.map(m=>m.id),expected);
    if (i>=0) times.push(ms);
  }
  return {extra,user,conversation,returned:expected.length,read:stats(times)};
}

// Fake the transport only. Count reads through the production cursor loop;
// the synthetic page size says nothing about cloud latency or capacity units.
async function pages() {
  const dynamo = Object.create(DynamoStore.prototype);
  dynamo.table = "fixture";
  let fetched = 0, calls = 0;
  dynamo.call = async (verb, body) => {
    assert.equal(verb,"Query");
    assert.equal(body.ConsistentRead,true);
    assert.equal(body.ExpressionAttributeValues[":pk"].S,"USER#a");
    assert.equal(body.ExpressionAttributeValues[":prefix"].S,"COURSE#c#MSG#");
    assert.equal(body.ExclusiveStartKey?.sk.S, calls ? String(calls) : undefined);
    assert.ok(++calls <= 10);
    const Items = Array.from({length:100}, () => {
      const i = fetched++;
      return {data:{S:JSON.stringify(message(i,"a",i%10 ? "other" : "target"))}};
    });
    return {Items, LastEvaluatedKey:calls < 10 ? {sk:{S:String(calls)}} : undefined};
  };
  const db = Object.assign(Object.create(StudyBridgeDatabase.prototype),{mode:"dynamodb",dynamo});
  const items = await db.listMessages("a","c",80,"target");
  assert.deepEqual(items.map(m=>m.id),Array.from({length:80},(_,i)=>"m"+(200+10*i)));
  return {calls, fetched, returned:items.length};
}

async function attachment(file) {
  const db=local(file);
  const body = Buffer.alloc(1024*1024, 42);
  const id = "CHAT#fixture";
  await db.writeMaterial("a","c",id,[{dataUrl:"data:application/pdf;base64,"+body.toString("base64")}]);
  const fresh=local(file);
  assert.equal(await fresh.readMaterial("b","c",id),null);
  const [item] = await fresh.readMaterial("a","c",id);
  assert.deepEqual(Buffer.from(item.dataUrl.split(",")[1],"base64"),body);
  const ref = await fresh.local.read(s=>s.materials["a#c#"+id].file);
  return {payload:body.length,externalJson:ref.bytes,metadataStore:(await fs.stat(file)).size};
}

// Exercise real storage methods without HTTP, password checks or a model.
// Cross-version runs can omit this part if the other revision predates note storage.
async function businessWrites(file, unrelated, mode) {
  const { normalizeBatch, storedItems } = require("../../lib/schedule-batch");
  const db = local(file), notes = require("../../lib/course-notes").create(db);
  await db.local.write(state => {
    for (const userId of ["a","b"]) {
      state.users[userId] = { id:userId, email:userId+"@example.invalid" };
      const id = "course_"+userId;
      state.courses[id] = { id, userId, name:"Calculus" };
    }
    state.documents.note = {id:"note", userId:"a", courseId:"course_a", kind:"document",
      title:"Blank", text:"", sourcePageCount:1, blankNote:true};
    for (let i=0; i<unrelated; i++) {
      const m = {...message(i,"b","default"), courseId:"course_b", kind:"message", role:"assistant", content:"x".repeat(2320)};
      state.messages[m.id] = m;
    }
  });
  const initialBytes = (await fs.stat(file)).size;
  const courseGuard = await db.getCourse("a","course_a");
  const save = db.local.save.bind(db.local);
  let writes = 0, warmupWrites = 0;
  db.local.save = async draft => { await save(draft); writes++; };
  const samples = {};
  const sampler = mode && require("./storage-segments.cjs");
  const meter = sampler && sampler.aggregate(stats);
  const probe = meter && sampler.observe(require("../../lib/request-trace"), db.local, meter);
  try {
    for (let i=0; i<=20; i++) {
      const item = normalizeBatch({timeZone:"Asia/Shanghai",items:[{title:"Worksheet "+i, courseId:"course_a",
        course:"Calculus",kind:"DDL",startsAt:"2027-01-"+String(i+1).padStart(2,"0")+"T18:00"}]});
      const page = {version:i,items:[{type:"text",color:"#003377",width:.015,x:.15,y:.4,text:"Annotation "+i}]};
      const session = {userId:"a", tokenHash:"fixture"+i, expiresAt:Date.now()+3600000};
      const chat = {id:"chat"+i,userId:"a",courseId:"course_a",conversationId:"default",role:"user",content:"Question "+i};
      const actions = [
        ["session",()=>db.createSession(session)], ["message",()=>db.createMessage(chat,{courseGuard})],
        ["schedule",()=>db.importScheduleBatch("a",item)], ["note",()=>notes.save("a","course_a","note",1,page)]
      ];
      if (probe && i) {
        if (i === 1) warmupWrites = writes;
        const ordered = actions.slice(i%4).concat(actions.slice(0,i%4));
        const run = ([name, work]) => probe.run(name, work);
        if (mode === "parallel") {
          const results = await Promise.allSettled(ordered.map(run));
          const failure = results.find(r => r.status === "rejected");
          if (failure) throw failure.reason;
        } else {
          for (const action of ordered) await run(action);
        }
        continue;
      }
      for (let j=0; j<actions.length; j++) {
        const [name,work] = actions[(i+j)%actions.length];
        const before = writes, start = performance.now();
        await work();
        const ms = performance.now()-start;
        const sample = samples[name] ||= { times:[], saves:0 };
        if (!i) sample.firstSaves = writes-before;
        else { sample.times.push(ms); sample.saves += writes-before; }
      }
    }
  } finally { probe?.close(); }
  const fresh = local(file), read = require("../../lib/course-notes").create(fresh).read;
  const messages = await fresh.listMessages("a","course_a",Infinity,"default");
  assert.equal(messages.length,21);
  assert.equal((await fresh.listMessages("b","course_b",Infinity)).length,unrelated);
  assert.deepEqual(await fresh.listMessages("b","course_a",Infinity),[]);
  const schedules = storedItems(await fresh.listCourses("a"),await fresh.listDocuments("a","course_a"),"a");
  assert.equal(schedules.length,21);
  for (let i=0; i<=20; i++) {
    assert.equal((await fresh.getSession("fixture"+i)).userId,"a");
    assert.ok(messages.some(m=>m.id==="chat"+i && m.content==="Question "+i));
    assert.ok(schedules.some(s=>s.title==="Worksheet "+i));
  }
  assert.deepEqual(await fresh.listDocuments("b","course_a"),[]);
  const last = await read("a","course_a","note",1);
  assert.equal(last.version,21);
  assert.equal(last.items[0].text,"Annotation 20");
  assert.deepEqual(await read("b","course_a","note",1),{version:0,items:[]});
  if (meter) {
    const operations = meter.summary();
    for (const sample of Object.values(operations)) {
      assert.equal(sample.total, 20);
      assert.equal(sample.valid, sample.total);
      for (const stat of [sample.operation, sample.queue, sample.save]) {
        assert.equal(stat.n, sample.total);
        assert.ok(stat.p50 >= 0 && stat.p95 >= stat.p50);
      }
    }
    return { mode, operations, physicalSaves: writes - warmupWrites };
  }
  const paths = Object.fromEntries(Object.entries(samples).map(([k,{times,...rest}])=>[k,{...rest,...stats(times)}]));
  return {unrelated,initialBytes,finalBytes:(await fs.stat(file)).size,paths};
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"sb-storage-fixture-"));
  const at = id => path.join(root, id+".json");
  try {
    if (segments) return { synthetic:true, units:"ms", production:false, scope:"local writes only",
      windows: [await businessWrites(at("serial"),1600,"serial"), await businessWrites(at("parallel"),1600,"parallel")] };
    if (flows) return {synthetic:true,node:process.version,platform:process.platform,units:"ms, bytes",
      flows:[await businessWrites(at("small"),32), await businessWrites(at("large"),1600)]};
    const write = [];
    for (const kib of [256,4096]) write.push(...await writes(at("write"+kib), kib*1024));
    const read = [];
    for (const [extra,user,conversation] of [[0,"a","target"],[8000,"b","target"],[8000,"a","other"],[8000,"a","target"]]) {
      read.push(await reads(at("read"+read.length),extra,user,conversation));
    }
    return {synthetic:true,node:process.version,platform:process.platform,units:"ms, bytes",write,read,
      simulatedPages:await pages(),attachment:await attachment(at("attachment"))};
  } finally { await fs.rm(root,{recursive:true,force:true}); }
}
main().then(data=>console.log(JSON.stringify(data))).catch(error=>{ console.error(error); process.exitCode=1; });
