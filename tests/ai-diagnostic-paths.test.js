"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const trace = require("../lib/request-trace");
const { readAiEvents } = require("../lib/ai-reply-stream");

function invoke(entryId, work) {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.setHeader = (_, value) => { res.id = value; };
  return trace.request({ method:"POST", url:"/api/courses/SECRET/chat?x=SECRET",
    headers:{"x-request-id":entryId} }, res, async () => {
    const value = await work(res);
    res.writableFinished = true;
    res.emit("finish");
    return value;
  });
}

test("entry IDs link attempts without replacing server identity or leaking arbitrary diagnostic fields", async t => {
  const events = [], entry = randomUUID(), holdId = randomUUID();
  t.mock.method(console, "log", text => events.push(JSON.parse(text)));
  const ids = await Promise.all([entry, entry, "SECRET"].map(id => invoke(id, async res => {
    trace.account("reserve", "held", { scope:"user", holdId, inputTokens:240000, estimateMicros:751840,
      providerRequestId:"Bearer SECRET", userId:"SECRET", operationId:"SECRET", model:"SECRET", email:"SECRET" });
    trace.account("SECRET", "SECRET", {costId:"SECRET"});
    trace.account("release", "released", {scope:"user", holdId, amountMicros:0});
    return res.id;
  })));
  assert.equal(new Set(ids).size, 3);
  assert.ok(!ids.includes(entry));
  for (const [index,id] of ids.entries()) {
    const selected = events.filter(e => e.requestId === id);
    assert.ok(selected.every(e => e.entryId === (index===2 ? undefined : entry) && !isNaN(Date.parse(e.at))));
    const reserved = selected.find(e => e.stage==="reserve");
    assert.equal(reserved.holdId, holdId);
    assert.equal(reserved.inputTokens, 240000);
    assert.equal(reserved.estimateMicros,751840);
    assert.equal(selected.find(e=>e.stage==="release").amountMicros,0);
  }
  assert.doesNotMatch(JSON.stringify(events), /SECRET/);
});

test("diagnostic reason distinguishes personal holds, provider refusal and an unknown 429", async t => {
  t.mock.method(console, "log", () => {});
  for (const [error, reason] of [
    [{code:"AI_ALLOWANCE_INSUFFICIENT"},"allowance_exceeded"],
    [{code:"AI_ALLOWANCE_PENDING"},"allowance_pending"],
    [{code:"AI_PROVIDER_RATE_LIMITED"},"provider_rate_limit"],
    [{costGuard:true},"cost_guard"],
    [{},"unknown"]
  ]) await invoke(randomUUID(), async res => {
    const info = trace.failure(error,429);
    assert.deepEqual(info,{reason,traceId:res.id,diagnosticStatus:429});
  });
});

test("missing stream terminator and explicit provider throttle remain distinguishable after a partial delta", async () => {
  for (const [extra, expected] of [
    ["", "connection_interrupted"],
    ['data: {"type":"error","error":{"code":"rate_limit_exceeded","message":"SECRET"}}\n\n',"provider_rate_limit"],
    ['data: {"type":"response.incomplete","response":{"status":"incomplete"}}\n\n',"provider_error"]
  ]) {
    const stream = new Response('data: {"type":"response.output_text.delta","delta":"hello"}\n\n'+extra);
    let value="";
    await assert.rejects(readAiEvents(stream,"responses",{onDelta: piece=>{value+=piece;}}),
      e => e.delivered && trace.reason(e)===expected && !e.message.includes("SECRET"));
    assert.equal(value,"hello");
  }
});

test("only explicit provider evidence identifies throttling for both stream APIs", async () => {
  for (const kind of ["responses", "chat"]) {
    for (const [error, reason] of [
      [{code:"rate_limit_exceeded"}, "provider_rate_limit"],
      [{type:"rate_limit_exceeded"}, "provider_rate_limit"],
      [{type:"insufficient_quota"}, "provider_error"],
      [{code:"insufficient_quota",type:"rate_limit_exceeded"}, "provider_error"],
      [{message:"PRIVATE 429"}, "provider_error"]
    ]) {
      const data = JSON.stringify({type:"error",error});
      await assert.rejects(readAiEvents(new Response("data: "+data+"\n\n"),kind,{}),
        e=>trace.reason(e)===reason && !e.message.includes("PRIVATE"));
    }
  }
});
