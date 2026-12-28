"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createAiUsage } = require("../lib/ai-usage");
const { SOL_MODEL } = require("../lib/ai-models");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const trace = require("../lib/request-trace");

async function fixture(t, cloud = false, remaining = 721200) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"quota-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const db = new StudyBridgeDatabase();
  db.local.file = path.join(dir, "local.json");
  db.dynamo = cloud ? memoryDynamo().store : null;
  const user = {id:"student",membershipTier:"plus", email:"student@example.test"};
  if (cloud) await db.dynamo.put("USER#student","PROFILE","user",user);
  else await db.createUser(user);
  const evidence = { paid:[], events:[] };
  t.mock.method(trace, "account", (stage, reason, fields) => evidence.events.push({stage, reason, ...fields}));
  const usage = createAiUsage({db, entitlement:async ()=>"2099-01-01T00:00:00Z", request:async (url, options, attribution) => {
    const body = JSON.parse(options.body);
    assert.equal(body.input.length, 15);
    if (url.endsWith("/input_tokens")) {
      await evidence.duringCount?.();
      return Response.json(evidence.payload || {input_tokens:evidence.tokens}, {status:evidence.status || 200,headers:{"x-request-id":"req_count_1"}});
    }
    evidence.paid.push({body,attribution});
    return evidence.generation?.() || Response.json({usage:{input_tokens:evidence.tokens, output_tokens:100}});
  }});
  const spent = await usage.reserve("student",2000000-remaining);
  await usage.settle(spent, spent.amount);
  const balance = () => usage.status("student");
  assert.equal((await balance()).remainingUsd,remaining/1e6);
  evidence.events.length = 0;
  function send(tokens = 240000, web = true, model = SOL_MODEL) {
    evidence.tokens = tokens;
    return usage.run("student",() => usage.fetch("https://api.openai.com/v1/responses", {
      method:"POST",body:JSON.stringify({model,input:Array.from({length:15},(_,n) => ({ role:"user", content:"private evidence " + n })),
        ...(web && {tools:[{type:"web_search"}]})})
    }));
  }
  return {db,usage,send,balance,e:evidence};
}

for (const cloud of [false,true]) {
  test((cloud ? "Dynamo" : "local") + " two large Sol web requests at displayed 36% stop before generation and expose the reservation minimum", async t => {
    const {balance,send,e} = await fixture(t,cloud), start = await balance();
    for (let n=0; n<2; n++) {
      await assert.rejects(send(), {statusCode:429, code:"AI_ALLOWANCE_INSUFFICIENT", usageError:true});
      assert.deepEqual(await balance(),start);
    }
    assert.equal(e.paid.length,0);
    const denied = e.events.filter(x=>x.reason === "allowance_exceeded");
    assert.equal(denied.length,2);
    assert.equal(new Set(denied.map(x=>x.holdId)).size,2);
    for (const item of denied) {
      assert.equal(item.availableMicros,721200);
      assert.equal(item.estimateMicros,751840);
      assert.ok(e.events.some(x=>x.stage==="estimate" && x.inputTokens===240000 && x.providerRequestId==="req_count_1" && x.holdId===item.holdId));
    }
    assert.doesNotMatch(JSON.stringify(e.events), /student|private evidence/);
  });
  test((cloud ? "Dynamo" : "local") + " quota admission uses the live balance after counting, preserving output when a hold clears", async t => {
    const {usage,e,send,balance} = await fixture(t,cloud);
    const hold = await usage.reserve("student",120000);
    await assert.rejects(send(240000,false), {code:"AI_ALLOWANCE_PENDING"});
    assert.equal((await balance()).pendingUsd,0.12);
    e.duringCount = () => usage.settle(hold,0);
    await send(240000,false);
    assert.equal(e.paid.length,1);
    assert.equal(e.paid[0].body.max_output_tokens,8192);
    assert.equal((await balance()).pendingUsd,0);
  });
}

for (const [model,tokens,web,amount] of [
  [SOL_MODEL,140000,true,620880], [SOL_MODEL,240000,false,681920], ["gpt-6-luna",240000,true,62544]
]) {
  test("36% control keeps all inputs and output headroom: "+[model,tokens,web].join("/"), async t => {
    const {e,send,balance} = await fixture(t);
    await send(tokens,web,model);
    assert.equal(e.paid.length,1);
    const {body,attribution} = e.paid[0];
    assert.equal(body.model,model);
    assert.equal(body.max_output_tokens,8192);
    assert.equal(body.max_tool_calls,web?2:undefined);
    assert.equal(attribution.estimateMicros,amount);
    assert.ok(attribution.holdId);
    assert.equal(body.holdId,undefined);
    const timeline = e.events.filter(x=>x.holdId===attribution.holdId);
    assert.deepEqual(timeline.map(x=>x.stage),["estimate","reserve","settle"]);
    const end = await balance();
    assert.equal(end.pendingUsd,0);
    assert.equal(Math.round(end.usedUsd*1e6),1278800+timeline.at(-1).amountMicros);
  });
}

test("token-count throttling is a provider refusal, not personal quota or transport failure", async t => {
  const {e,send,balance} = await fixture(t);
  e.status = 429;
  e.payload = {error:{code:"rate_limit_exceeded"}};
  await assert.rejects(send(), {code:"AI_PROVIDER_RATE_LIMITED"});
  assert.equal(e.paid.length,0);
  assert.equal((await balance()).pendingUsd,0);
  assert.equal(e.events[0].reason,"provider_rate_limit");
  assert.equal(e.events[0].providerRequestId,"req_count_1");
});

test("a failed settlement never silently retries as a zero-value release", async t => {
  const {db,e,send,balance} = await fixture(t);
  const change = db.changeAiUsage.bind(db);
  e.generation = () => {
    let fail = true;
    db.changeAiUsage = async (...args) => {
      if (fail) { fail=false; throw Error("failed settlement"); }
      return change(...args);
    };
  };
  await assert.rejects(send(140000), /failed settlement/);
  assert.equal((await balance()).pendingUsd,0.62088);
  assert.ok(e.events.some(x=>x.stage==="settle" && x.reason==="storage_error"));
  assert.equal(e.events.some(x=>x.reason==="released"),false);
});

test("a daily provider budget refusal and an unknown provider cost keep their own IDs and scopes", async t => {
  const {db,e} = await fixture(t);
  const {createCostGuard} = require("../lib/ai-cost-guard");
  const guard = createCostGuard({db,env:{AI_PLATFORM_DAILY_BUDGET_USD:"1"}});
  const row = {id:crypto.randomUUID(),holdId:crypto.randomUUID(),source:"study",payer:"user",startedAt:new Date().toISOString(),userId:"student",estimateMicros:820000,model:SOL_MODEL};
  const finish = await guard.admit(row,"private fingerprint");
  const blocked = {...row,id:crypto.randomUUID(),holdId:crypto.randomUUID()};
  await assert.rejects(guard.admit(blocked,"another fingerprint"), {costGuard:true});
  await finish(null,true);
  assert.deepEqual(e.events.map(x=>[x.scope,x.stage,x.reason,x.costId,x.holdId]),[
    ["platform","reserve","held",row.id,row.holdId],
    ["platform","reserve","cost_guard",blocked.id,blocked.holdId],
    ["platform","settle","unknown",row.id,row.holdId]
  ]);
  assert.equal(e.events.at(-1).amountMicros,undefined);
  assert.doesNotMatch(JSON.stringify(e.events), /student|fingerprint/);
});

test("a detached streaming response releases the personal hold exactly once", async t => {
  const {e,usage,balance} = await fixture(t);
  e.tokens = 140000;
  e.generation = () => new Response(null);
  await assert.rejects(usage.run("student",()=>usage.fetch("https://api.openai.com/v1/responses",{
    method:"POST",body:JSON.stringify({model:SOL_MODEL,input:Array(15).fill("item"),stream:true})
  })));
  assert.equal((await balance()).pendingUsd,0);
  assert.equal(e.events.filter(x=>x.reason==="released").length,1);
});

for (const [name,status,payload,code,reason] of [
  ["untyped rejection",429,{},"AI_PROVIDER_ERROR","provider_error"],
  ["provider credit via type",429,{error:{type:"insufficient_quota"}},"AI_PROVIDER_ERROR","provider_error"],
  ["provider quota",429,{error:{code:"insufficient_quota"}},"AI_PROVIDER_ERROR","provider_error"],
  ["unavailable provider",503,{error:{message:"private evidence"}},"AI_PROVIDER_ERROR","provider_error"],
  ["malformed count",200,{input_tokens:-1},"AI_PROVIDER_ERROR","provider_error"],
  ["lost connection",null,null,"AI_CONNECTION_INTERRUPTED","connection_interrupted"]
]) {
  test("counting failure: "+name, async t => {
    const {e,send,balance} = await fixture(t);
    e.status = status;
    e.payload = payload;
    if (!status) e.duringCount = () => { throw new TypeError("private evidence"); };
    await assert.rejects(send(), {code});
    assert.equal(e.paid.length,0);
    assert.equal((await balance()).pendingUsd,0);
    assert.equal(e.events[0].reason,reason);
    assert.equal(e.events[0].web,true);
    assert.doesNotMatch(JSON.stringify(e.events), /student|private evidence/);
  });
}

for (const available of [751839,751840]) {
  test("Sol web minimum is enforced down to one microdollar: "+available, async t => {
    const {e,send,balance} = await fixture(t,false,available);
    if (available === 751839) {
      await assert.rejects(send(),{code:"AI_ALLOWANCE_INSUFFICIENT"});
      assert.equal(e.paid.length,0);
      assert.equal((await balance()).remainingUsd,available/1e6);
    } else {
      await send();
      assert.equal(e.paid[0].body.max_output_tokens,256);
      assert.equal(e.paid[0].attribution.estimateMicros,available);
    }
    assert.equal((await balance()).pendingUsd,0);
  });
}

test("failed provider guard reservation records the storage error without account details",async t => {
  const {db,e} = await fixture(t);
  const {createCostGuard} = require("../lib/ai-cost-guard");
  db.changeAiCostControl = async () => { throw Error("test outage"); };
  const row = {id:crypto.randomUUID(),holdId:crypto.randomUUID(),source:"study",payer:"user",startedAt:new Date().toISOString(),userId:"student",estimateMicros:820000,model:SOL_MODEL};
  await assert.rejects(createCostGuard({db}).admit(row,"private fingerprint"),/test outage/);
  assert.equal(e.events.length,1);
  const event = e.events[0];
  assert.deepEqual([event.stage,event.reason,event.costId,event.holdId],["reserve","storage_error",row.id,row.holdId]);
  assert.doesNotMatch(JSON.stringify(event), /student|fingerprint/);
});
