"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../public/app.js"), "utf8");
const apiSource = source.slice(source.indexOf("  async function api("), source.indexOf("  function setToast("));
const server = "25e18b2b-37a2-4cbe-98a4-bdb54bda836b";
const bodyId = "92b4458d-052b-436a-bdf5-961c1ad803dd";
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const sse = packet => new Response("event: " + packet.event + "\ndata: " + JSON.stringify(packet) + "\n\n",
  { headers: { "content-type":"text/event-stream", "x-request-id":server } });

function client(reply, lang = "zh-CN") {
  const requests = [], reports = [];
  const window = { StudyBridgeChatStream:require("../public/chat-stream") };
  window.StudyBridgeRequestDiagnostics = require("../public/request-diagnostics");
  const context = vm.createContext({window, FormData, crypto, Headers,
    state:{user:{id:"student"},page:"study"}, ui:{text:x=>x, getLanguage:()=>lang, message:(strings,...args)=>String.raw({raw:strings},...args)},
    usageView:{refresh(){}}, feedbackView:{remember:report=>reports.push(report)}, scheduleReads:{afterWrite(){}},
    fetch: async (path, init) => { requests.push(init); return reply(path, init); }});
  const api = vm.runInContext(apiSource+";api", context);
  return { requests, reports, ask:(options={}) => api("/api/courses/math/chat",
    {method:"POST",body:{requestId:bodyId},...options}) };
}

test("each retry sends a new entry ID and reports the confirmed server ID without changing the submission ID", async () => {
  const c = client(() => Response.json({error:"old", reason:"allowance_exceeded", traceId:bodyId},
    {status:429,headers:{"x-request-id":server,"retry-after":"12"}}));
  for (let i=0;i<2;i++) {
    await assert.rejects(c.ask(), e => e.status === 429 && e.retryAfter === 12 && e.traceId === server &&
      e.message.includes(server) && e.message.includes("额度") && !e.message.includes(bodyId));
    assert.equal(c.reports[i].requestId, server);
    assert.equal(JSON.parse(c.requests[i].body).requestId, bodyId);
  }
  const ids = c.requests.map(req=>new Headers(req.headers).get("x-request-id"));
  ids.forEach(id=>assert.match(id,uuid));
  assert.equal(new Set([...ids,bodyId,server]).size,4);
});

test("a lost response has only its own entry number, and a cancelled request is not reported as a failure", async () => {
  const c = client(()=>{ throw TypeError("transport details"); });
  await assert.rejects(c.ask(), /连接中断/);
  const sent = new Headers(c.requests[0].headers).get("x-request-id");
  assert.match(sent,uuid);
  assert.equal(c.reports[0].requestId,sent);
  const stopped = client(()=>{throw new DOMException("cancelled","AbortError");});
  await assert.rejects(stopped.ask({signal:AbortSignal.abort()}), {name:"AbortError"});
  assert.equal(stopped.reports.length,0);
});

test("post-header interruptions and explicit stream errors use the correct reason and the same trace",async () => {
  for (const [reason, label] of [["allowance_pending", /预留/],["cost_guard",/平台/],["provider_rate_limit",/供应商/],["provider_error",/服务/],["unknown",/原因/]]) {
    const c = client(()=>sse({event:"error",reason,diagnosticStatus:429,traceId:bodyId,error:"opaque upstream information"}));
    await assert.rejects(c.ask({onProgress(){}}), e=>e.status===429 && e.traceId===server && label.test(e.message) && !/opaque|transport details/.test(e.message));
    assert.equal(c.reports[0].requestId,server);
  }
  const c=client(()=>sse({event:"progress",phase:"writing"}));
  await assert.rejects(c.ask({onProgress(){}}), e=>e.traceId===server && e.message.includes("连接中断"));
  assert.equal(c.reports[0].requestId,server);
  assert.equal(c.reports[0].stream,true);
});

test("an unclassified 429 cannot identify an allowance or provider limit or reuse an arbitrary response header", async () => {
  const c=client(()=>Response.json({error:"No allowance left",requestId:bodyId}, {status:429,headers:{"x-request-id":"incorrect"}}),"en");
  await assert.rejects(c.ask(), e=>e.status===429 && !/allowance|provider|incorrect/i.test(e.message) && uuid.test(e.traceId) && e.traceId!==bodyId);
  assert.equal(c.reports[0].requestId,new Headers(c.requests[0].headers).get("x-request-id"));
});

test("a background task uses the failed operation trace, never a poll or the business receipt", () => {
  const ctx = {userId:"a",courseId:"m",conversationId:"chat"};
  const tasks = require("../public/study-tasks").create({getContext:()=>ctx,request:()=>{},text:x=>x});
  const job = {id:"j",status:"partial",error:"incomplete",reason:"provider_rate_limit",traceId:server,requestId:bodyId};
  const html = tasks.html(job);
  assert.ok(html.includes(server) && !html.includes(bodyId));
  assert.match(html,/供应商/);
  assert.doesNotMatch(tasks.html({...job,traceId:undefined}), /请求号/);
  assert.doesNotMatch(tasks.html({...job,status:"completed"}), /请求号/);
});

test("empty success is valid only for the generic 204 path, malformed JSON cannot expose contents or imply quota",async () => {
  const empty = client(()=>new Response(null, {status:204}));
  assert.deepEqual(Object.keys(await empty.ask()),[]);
  const invalid = client(()=>new Response("PRIVATE_RESPONSE",{headers:{"x-request-id":server}}));
  await assert.rejects(invalid.ask(), e=>e.traceId===server && e.message.includes("未收到完整响应") &&
    !/PRIVATE_RESPONSE|额度|连接中断/.test(e.message));
  const diagnostics = require("../public/request-diagnostics");
  await assert.rejects(diagnostics.request(async()=>new Response(null,{status:204}),"/api/chat",{}, {read:r=>r.json()}), /未收到完整响应/);
});
