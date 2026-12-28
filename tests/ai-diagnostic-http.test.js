"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {once} = require("node:events");
const {spawn} = require("node:child_process");

async function replay(t, scenario, cases) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-diagnostics-"));
  const file = path.join(dir,"local.json");
  const password = randomUUID();
  const child = spawn(process.execPath,["tests/fixtures/diagnostic-server.cjs",scenario], {
    cwd:path.join(__dirname,".."),env:{...process.env, NODE_ENV:"test",PORT:"0",STUDYBRIDGE_DB:"local",
      LOCAL_DB_FILE:file,SAMPLE_PASSWORD:password,STUDY_REQUEST_TRACE:"all"},stdio:["ignore","pipe","pipe"]
  });
  let out="", errors="";
  const closed = once(child,"close");
  const stop = async () => { if (child.exitCode===null) child.kill(); await closed; };
  t.after(async()=>{await stop(); await fs.rm(dir,{recursive:true,force:true});});
  child.stderr.on("data",s=>{errors+=s;});
  const base = await new Promise((resolve,reject)=>{
    child.once("error",reject);
    child.once("exit",()=>reject(Error(errors.slice(-300))));
    child.stdout.on("data",s=>{
      out+=s;
      const port=out.match(/localhost:(\d+)/)?.[1];
      if (port) resolve("http://127.0.0.1:"+port);
    });
  });
  const post = (uri,body,h={})=>fetch(base+uri, {method:"POST",headers:{"content-type":"application/json",...h},body:JSON.stringify(body)});
  const login = await post("/api/auth/login?view=workspace",{identifier:"student@example.test",password});
  assert.equal(login.status,200);
  const cookie = login.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ");
  const balance = async ()=>(await (await fetch(base+"/api/me/ai-usage",{headers:{cookie}})).json()).usage;
  const start=await balance();
  assert.equal(start.remainingUsd,0.7212);
  const attempts=[];
  for (const [stream,expected] of cases) {
    const entryId = randomUUID();
    const r=await post("/api/courses/general/chat",{message:"PRIVATE_QUESTION "+randomUUID(),mode:"general",stream},
      {cookie,"x-request-id":entryId, accept:stream?"text/event-stream":"application/json"});
    const id=r.headers.get("x-request-id"), text=await r.text();
    assert.ok(id && id!==entryId && !attempts.some(a=>a.id===id));
    assert.doesNotMatch(text,/PRIVATE_UPSTREAM_DETAIL|PRIVATE_CONNECTION_DETAIL|req_answer_abc|req_count_abc/);
    if (expected) {
      const data=stream?JSON.parse(text.match(/event: error\ndata: (.+)/)?.[1]||"{}"):JSON.parse(text);
      assert.equal(data.reason,expected);
      assert.equal(data.traceId,id);
      assert.equal(data.diagnosticStatus,expected==="connection_interrupted"?(scenario==="reset"?500:502):429);
      assert.equal(r.status,stream?200:data.diagnosticStatus);
      if (scenario==="cut") assert.ok(data.messages.some(m=>m.interrupted && m.content==="Answer"));
    } else {
      assert.equal(r.status,stream?200:201);
      assert.match(text,/Answer complete/);
    }
    attempts.push({entryId,id,expected});
  }
  const end=await balance();
  assert.equal(end.pendingUsd,0);
  if (cases.every(c=>c[1])) assert.equal(end.usedUsd,start.usedUsd);
  else assert.ok(end.usedUsd>start.usedUsd);
  await stop();
  const disk=JSON.parse(await fs.readFile(file,"utf8"));
  const costs=Object.values(disk.aiCosts||{}).flatMap(Object.values);
  const events=out.split("\n").filter(s=>s.startsWith("{")).map(s=>JSON.parse(s));
  for (const privateValue of ["PRIVATE_QUESTION","PRIVATE_UPSTREAM_DETAIL","PRIVATE_CONNECTION_DETAIL","req_answer_abc",
      "student@example.test","PRIVATE_FAKE_KEY",password,cookie.split("=")[1]]) assert.ok(!(out+errors).includes(privateValue));
  for (const {entryId,id,expected} of attempts) {
    const linked=events.filter(e=>e.requestId===id);
    assert.ok(linked.every(e=>e.entryId===entryId && Number.isFinite(Date.parse(e.at))));
    const entry=linked.find(e=>e.event==="entry"), last=linked.find(e=>e.event==="request");
    assert.ok(entry && last);
    assert.equal(last.reason,expected);
    const count=linked.find(e=>e.stage==="estimate");
    assert.ok(count.holdId);
    if (scenario==="count-limit") {
      assert.equal(count.providerRequestId,"req_count_denied");
      assert.equal(costs.length,0);
      continue;
    }
    const hold=linked.find(e=>e.scope==="user" && e.stage==="reserve");
    assert.equal(count.holdId,hold.holdId);
    if (scenario==="large") {
      assert.equal(hold.estimateMicros,751840);
      assert.equal(hold.reason,"allowance_exceeded");
      assert.equal(hold.availableMicros,721200);
      assert.ok(!linked.some(e=>e.event==="dispatch"));
      assert.equal(costs.length,0);
    } else {
      const row=costs.find(value=>value.traceId===id);
      assert.equal(row.holdId,hold.holdId);
      assert.equal(row.id,linked.find(e=>e.event==="dispatch").costId);
      assert.equal(row.id,linked.find(e=>e.stage==="receipt").costId);
      assert.ok(linked.some(e=>e.scope==="user" && e.stage===(expected?"release":"settle") && e.holdId===hold.holdId));
      if (scenario!=="reset") assert.equal(row.providerRequestId,"req_answer_abc");
      assert.equal(row.status,!expected?"calculated":expected==="connection_interrupted"?"unknown":"rejected");
      if (expected) assert.equal(row.diagnosticReason,expected);
    }
  }
}
test("36% local refusal has a separate trace for each JSON and SSE attempt, with no dispatch", {timeout:18000}, t=>
  replay(t,"large",[[false,"allowance_exceeded"],[true,"allowance_exceeded"]]));
for (const [scenario,stream,expected] of [
  ["small",true],["luna",false],["offline",false],
  ["limited",true,"provider_rate_limit"],["count-limit",false,"provider_rate_limit"],
  ["untyped",true,"provider_error"],["credit-type",false,"provider_error"],
  ["upstream-credit",false,"provider_error"],["cut",true,"connection_interrupted"],["reset",false,"connection_interrupted"]
]) test("HTTP linked request, ledger and settlement for "+scenario,{timeout:18000},t=>replay(t,scenario,[[stream,expected]]));
