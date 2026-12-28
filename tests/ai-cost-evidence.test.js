"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {StudyBridgeDatabase} = require("../lib/database");
const {memoryDynamo} = require("./helpers/community-dynamo");
const {createAiCosts} = require("../lib/ai-costs");
const {reconcileCosts} = require("../lib/ai-cost-reconciliation");
const {reconcile} = require("../lib/study-recovery");
const day = "2026-11-20", time = Date.parse(day+"T23:59:59Z");
const pending = {id:"cost-id",startedAt:new Date(time).toISOString(),userId:"alice",source:"study",payer:"user",
  operationId:"task",studyToken:"claim",studyBatchId:"b1",status:"pending",amountMicros:null,estimateMicros:500};

async function fixture(t, dynamo) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-evidence-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const db = new StudyBridgeDatabase();
  db.local.file = path.join(dir,"local.json");
  db.dynamo = dynamo ? memoryDynamo().store : null;
  await db.aiCostSince(pending.startedAt);
  return db;
}

for (const dynamo of [false,true]) {
  test("viewing stale costs across UTC midnight never rewrites the receipt, Dynamo="+dynamo, async t => {
    const db = await fixture(t,dynamo);
    await db.putAiCost(pending);
    const service = createAiCosts({db,env:{},now:()=>time+660000});
    const report = await service.report(day,day);
    assert.equal(report.unknownRequests,1);
    assert.equal(report.estimatedUsd,0.0005);
    assert.deepEqual(await db.getStudyCost(day,pending.id),pending);
  });

  test("late receipts preserve owner, evidence and final amount, Dynamo="+dynamo, async t => {
    const db = await fixture(t,dynamo);
    await db.putAiCost(pending);
    const identified = {...pending,providerRequestId:"request-A"};
    await db.putAiCost(identified);
    await db.markAiCostUnresolved(identified);
    const before = await db.getStudyCost(day,pending.id);
    const settled = {...before,status:"calculated",amountMicros:750};
    for (const change of [{userId:"bob"},{operationId:"other"},{studyToken:"other"},{providerRequestId:"request-B"},
      {payer:"platform"},{status:"rejected",amountMicros:40},{amountMicros:-1}]) {
      await assert.rejects(db.putAiCost({...settled,...change}));
    }
    assert.deepEqual(await db.getStudyCost(day,pending.id),before);
    await db.putAiCost(settled);
    await db.putAiCost(settled);
    await assert.rejects(db.putAiCost({...settled,amountMicros:999}));
    await assert.rejects(db.putAiCost(pending));
    await db.markAiCostUnresolved(identified);
    assert.deepEqual(await db.listAiCosts([day]),[settled]);
  });
}

test("conflicting amounts cannot become zero or a known expense in either report", async t => {
  const db = await fixture(t,false);
  const rows = [
    ["unknown",0],["unknown",800],["pending",500],["calculated",-1],["rejected",42],["calculated","7"],
    ["rejected",0],["calculated",2000]
  ].map(([status,amountMicros],i)=>({...pending,id:"id"+i,status,amountMicros}));
  await db.local.write(s=>{s.aiCosts={[day]:Object.fromEntries(rows.map(r=>[r.id,r]))};});
  const report = await createAiCosts({db,env:{},now:()=>time+700000}).report(day,day);
  assert.equal(report.unknownRequests,6);
  assert.equal(report.calculatedUsd,0.002);
  const amounts = reconcileCosts(rows,{status:"available",days:[{day,amountUsd:3}]},day);
  assert.equal(amounts.features[0].unknownRequests,6);
  assert.equal(amounts.attributedUsd,0.002);
  assert.equal(amounts.daily[0].differenceUsd,2.998);
});

for (const kind of ["missing", "unknown", "wrong operation", "pending generation"]) {
  test("unverified "+kind+" blocks automatic replay without clearing either reservation",async t=>{
    const db = await fixture(t,false);
    const today = new Date().toISOString().slice(0,10);
    const hold = {account:"masked", amount:500,studyToken:"claim",operationId:kind==="wrong operation"?"other":"task"};
    const guard = {holds:{[pending.id]:hold},spent:0,userSpent:{}};
    await db.changeAiCostControl("guard:"+today,()=>guard);
    const job = {id:"task",status:"running",userId:"alice",courseId:"c",interruptions:["claim"],batches:[{id:"b1",status:"pending"}]};
    if (kind!=="missing") await db.putAiCost({...pending,startedAt:new Date().toISOString(),status:kind==="pending generation"?"pending":"unknown"});
    db.updateStudyJob = async (_u,_c,_j,change)=>change(structuredClone(job));
    db.getAiUsage = async ()=>({periods:{a:{holds:{self:hold}}}});
    db.changeAiUsage = async ()=>assert.fail("personal reservation changed");
    const result = await reconcile(db,job);
    assert.equal(result.receiptConflict.id,pending.id);
    assert.deepEqual(result.interruptions,job.interruptions);
    assert.deepEqual(await db.getAiCostControl("guard:"+today),guard);
  });
}

for (const dynamo of [false,true]) test("unknown generation is not automatically purchased again after midnight, Dynamo="+dynamo,async t=>{
  const db=await fixture(t,dynamo);
  const {attempt}=require("../lib/study-recovery");
  const prior={...pending,status:"unknown"};
  await db.putAiCost(prior);
  let calls=0;
  const service=createAiCosts({db,env:{},now:()=>time+2*86400000,request:async()=>{
    calls++;
    return Response.json({usage:{input_tokens:1,output_tokens:1}});
  }});
  const dispatch=(batchId,operationId)=>attempt.run({token:"another",kind:"automatic",retry:true,batchId,createdAt:pending.startedAt},()=>
    service.fetch("https://api.openai.com/v1/responses",{method:"POST",body:JSON.stringify({model:"gpt-6-luna",input:"mock"})},
      {operationId,userId:"alice",source:"study",estimateMicros:500}));
  await assert.rejects(dispatch("b1","task"),{costGuard:true});
  assert.equal(calls,0);
  await dispatch("b2","task");
  await dispatch("b1","other");
  assert.equal(calls,2);
  await db.putAiCost({...prior,status:"calculated",amountMicros:90});
  await dispatch("b1","task");
  assert.equal(calls,3);
});

test("offline triage preserves both unidentified costs without exposing private fields", async t => {
  const db=await fixture(t,false);
  const ledger=Object.fromEntries(Array.from({length:153},(_,i)=>["known"+i,{...pending,id:"known"+i,status:"calculated",amountMicros:10}]));
  ledger.rejected={...pending,id:"rejected",status:"rejected",amountMicros:0};
  ledger.first={...pending,id:"first",status:"unknown",source:"office",operationId:null,studyToken:null};
  ledger.second={...pending,id:"second",status:"unknown",outcome:"failed",input:"private text"};
  await db.local.write(s=>{
    s.aiCosts={[day]:ledger};
    s.studyJobs={task:{userId:"different"}};
    s.aiCostControl={["guard:"+day]:{holds:{second:{studyToken:"claim",operationId:"task"}}}};
    s.aiUsage={alice:{periods:{last:{holds:{reserved:{studyToken:"claim",operationId:"task"}}}}}};
  });
  const original=await fs.readFile(db.local.file);
  const result=require("node:child_process").spawnSync(process.execPath,
    [require.resolve("../scripts/review-ai-costs"),db.local.file], {encoding:"utf8",env:{}});
  assert.equal(result.status,2);
  const report=JSON.parse(result.stdout);
  assert.deepEqual([report.records,report.calculated,report.rejected,report.unresolved.length],[156,153,1,2]);
  assert.deepEqual(report.unresolved.map(r=>r.study),[false,true]);
  assert.ok(report.unresolved.every(r=>!r.hasRequestId && !r.hasResponseId && !r.inconsistentAmount));
  assert.ok(report.unresolved[1].identityConflict && report.unresolved[1].providerHold && report.unresolved[1].personalHold);
  assert.doesNotMatch(result.stdout,/alice|claim|task|private text|different|second|first/);
  assert.deepEqual(await fs.readFile(db.local.file),original);
});

for (const dynamo of [false,true]) test("a late stale mark cannot erase newer evidence or a concurrent final amount, Dynamo="+dynamo, async t=>{
  const db=await fixture(t,dynamo);
  await db.putAiCost(pending);
  const found={...pending,providerRequestId:"actual"};
  await db.putAiCost(found);
  await db.markAiCostUnresolved(pending);
  assert.deepEqual(await db.getStudyCost(day,pending.id),found);
  const results=await Promise.allSettled([150,300].map(amountMicros=>db.putAiCost({...found,status:"calculated",amountMicros})));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  const [saved]=await db.listAiCosts([day]);
  assert.equal(saved.providerRequestId,"actual");
  assert.equal(saved.amountMicros,results[0].status==="fulfilled"?150:300);
});

for (const dynamo of [false,true]) test("restart after a long stop checks older guards before releasing either reservation, Dynamo="+dynamo,async t=>{
  const db = await fixture(t,dynamo);
  const old = new Date(Date.now()-5*86400000).toISOString();
  const key = "guard:"+old.slice(0,10);
  const hold = {account:"masked",amount:500,studyToken:"claim",operationId:"task"};
  const guard = {holds:{[pending.id]:hold},spent:0,userSpent:{}};
  await db.changeAiCostControl(key,()=>structuredClone(guard));
  let job = {id:"task",userId:"alice",courseId:"c",createdAt:old,interruptions:["claim"]};
  db.updateStudyJob = async (_u,_c,_id,change)=>job=change(structuredClone(job));
  let usage = {periods:{week:{holds:{self:hold}}}};
  db.getAiUsage = async ()=>usage;
  db.changeAiUsage = async (_u,change)=>usage=change(structuredClone(usage));

  await reconcile(db,job);
  assert.deepEqual(job.interruptions,["claim"]);
  assert.deepEqual(job.receiptConflict,{day:old.slice(0,10),id:pending.id,token:"claim"});
  assert.deepEqual(await db.getAiCostControl(key),guard);
  assert.deepEqual(usage.periods.week.holds.self,hold);

  await db.putAiCost({...pending,startedAt:old,status:"calculated",amountMicros:230});
  await reconcile(db,job);
  assert.deepEqual(job.interruptions,[]);
  assert.equal(job.receiptConflict,undefined);
  assert.deepEqual(usage.periods.week.holds,{});
  assert.deepEqual(await db.getAiCostControl(key),{holds:{},spent:230,userSpent:{masked:230}});
});

test("multi-page recovery discovers sparse guard keys, skipping unrelated control rows", async t=>{
  const db = await fixture(t,true);
  const date = n => new Date(Date.now()-n*86400000).toISOString().slice(0,10);
  for (let i=1; i<=105; i++) await db.changeAiCostControl("guard:"+date(i*2),()=>({holds:{}}));
  await db.changeAiCostControl("guard:"+date(1),()=>({holds:{}}));
  await db.changeAiCostControl("unrelated",()=>({}));
  const days = await db.studyGuardDays(date(204),new Set(["claim"]));
  assert.deepEqual(days,[date(0),date(1),...Array.from({length:102},(_,i)=>date((i+1)*2))]);
});

test("offline triage links the exact personal reservation even without a study token", async t => {
  const db = await fixture(t,false);
  await db.local.write(s=>{s.users.alice={id:"alice"};});
  const usage = require("../lib/ai-usage").createAiUsage({db,now:()=>time});
  const ticket = await usage.run("alice",()=>usage.reserve("alice",500));
  const row = {...pending,holdId:ticket.id,operationId:"http-attempt",studyToken:null};
  const aiUsage = {alice:await db.getAiUsage("alice")};
  const state = {aiCosts:{[day]:{[row.id]:row}},aiUsage};
  const inspect = () => require("../scripts/review-ai-costs").reviewCosts(state).unresolved[0];
  assert.ok(inspect().personalHold);
  assert.ok(!inspect().identityConflict);
  assert.doesNotMatch(JSON.stringify(inspect()),new RegExp(ticket.id));
  await usage.settle(ticket,0);
  aiUsage.alice = await db.getAiUsage("alice");
  assert.ok(!inspect().personalHold);
});

test("offline triage does not substitute a sibling hold or a duplicate key for an exact hold", () => {
  const row = {...pending,holdId:"wanted"};
  const holds = {sibling:{studyToken:"claim",operationId:"task"}};
  const periods = {one:{holds}};
  const state = {aiCosts:{[day]:{[row.id]:row}},aiUsage:{alice:{periods}}};
  const inspect = () => require("../scripts/review-ai-costs").reviewCosts(state).unresolved[0];
  assert.ok(!inspect().personalHold);
  holds.wanted = {...holds.sibling,operationId:"other"};
  assert.ok(inspect().identityConflict && !inspect().personalHold);
  holds.wanted = {...holds.sibling};
  assert.ok(inspect().personalHold && !inspect().identityConflict);
  periods.two = {holds:{wanted:{...holds.sibling}}};
  assert.ok(inspect().identityConflict && !inspect().personalHold);
});

test("offline triage flags ambiguous legacy reservations and malformed hold IDs", () => {
  const row = {...pending};
  const same = {studyToken:"claim", operationId:"task"};
  const state = {aiCosts:{[day]:{[row.id]:row}}, aiUsage:{alice:{periods:{
    first:{holds:{a:same}}, second:{holds:{b:same}}
  }}}};
  const inspect = () => require("../scripts/review-ai-costs").reviewCosts(state).unresolved[0];
  assert.ok(inspect().identityConflict && !inspect().personalHold);
  for (const key of ["", ["a"], 123]) {
    row.holdId = key;
    assert.ok(inspect().identityConflict && !inspect().personalHold);
  }
});
