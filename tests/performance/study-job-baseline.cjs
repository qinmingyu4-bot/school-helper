"use strict";
// Run from a clean project root: node tests/performance/study-job-baseline.cjs
// Standalone process only. No provider credentials, sockets, or persisted user data.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const { createRequire } = require("node:module");

if (require.main !== module) throw Error("Run this benchmark in its own process");
const offline = () => { throw Error("External traffic prohibited in baseline"); };
global.fetch = require("node:net").Socket.prototype.connect = offline;
process.env.NODE_ENV = "test";
process.env.STUDYBRIDGE_DB = "local";
process.env.LOCAL_DB_BACKUP_DISABLED = "true";
const project = createRequire(path.resolve("package.json"));
const { StudyBridgeDatabase } = project("./lib/database");
const { createStudyIndex } = project("./lib/study-index");
const { createStudyJobs } = project("./lib/study-jobs");
const { createAiCosts } = project("./lib/ai-costs");
const { createAiUsage, cost } = project("./lib/ai-usage");
const { detectSet } = project("./lib/problem-set");

// Fixed usage counts for a simulated request, not tokenizer measurements or bills.
const model = { plan: "gpt-6-luna", answer: "gpt-6.2-sol", verify: "gpt-6.2-sol" };
const latency = { plan: 20, answer: 50, verify: 25 };
const slotsHeldMs = 150;
const tickMs = 10;
const paper = { kind: "text", name: "questions.txt", text: Array.from({ length: 10 },
  (_, i) => (i + 1) + ". Explain opportunity cost.\n(a) State the definition.\n(b) Give one example.").join("\n") };
const userId = "student", courseId = "econ", conversationId = "default";
const days = d => d.slice(0,10);

function simulatedProvider(retry, calls) {
  let rejected = false;
  return async (url, options) => {
    const {input} = JSON.parse(options.body);
    const request = JSON.parse(input[1].content);
    const stage = request.proposedAnswers ? "verify" : request.evidence ? "answer" : "plan";
    const questions = request.proposedAnswers || request.questions;
    const ids = questions.map(q => q.id);
    const usage = {
      plan: { input_tokens: 1000, output_tokens: 200 },
      answer: { input_tokens: 500 + 200 * ids.length, output_tokens: 160 * ids.length },
      verify: { input_tokens: 500 + 300 * ids.length, output_tokens: 40 * ids.length }
    }[stage];
    // Both the token count and model completion are intercepted in memory.
    if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: usage.input_tokens });
    assert.equal(new URL(url).pathname, "/v1/responses");
    const t = performance.now();
    await delay(latency[stage], undefined, { signal: options.signal });
    let value;
    if (stage === "plan") {
      value = { questions: ids.map(id => ({ id, queries: ["opportunity cost"], dependsOn: [] })) };
    } else if (stage === "answer") {
      value = { answers: questions.map(q => ({
        id: q.id, parts: q.parts.map(id => ({
          id, status: "done", basis: "derived",
          text: id === "a" ? "Value of the next best alternative." : "Studying instead of working forgoes a wage.",
          sources: [request.evidence[q.id][0].ref]
        }))
      })) };
    } else {
      value = { checks: ids.map(id => {
        const invalid = retry && id === "q3" && !rejected;
        if (invalid) rejected = true;
        return { id, valid: !invalid };
      }) };
    }
    const micros = cost(model[stage], { usage });
    assert.ok(Number.isSafeInteger(micros));
    calls.push({ stage, ids, ...usage, micros, simulatedProviderMs: Math.round(performance.now()-t) });
    return Response.json({ output_text: JSON.stringify(value), usage });
  };
}

async function trial(scenario, dir) {
  const held = scenario === "queued", retry = scenario === "retry";
  process.env.LOCAL_DB_FILE = path.join(dir, "sample.json");
  const db = new StudyBridgeDatabase();
  assert.equal(db.mode, "local");
  assert.equal(db.local.file, process.env.LOCAL_DB_FILE);
  const user = await db.createUser({id:userId,email:"student@example.test",profile:{sbId:"student0"}});
  const course = await db.createCourse({id:courseId,userId,name:"Microeconomics"});
  await db.createDocument({userId,courseId,id:"lecture",title:"Lecture.txt",
    text:"Opportunity cost is the value of the next best alternative forgone. A student working one hour less gives up a wage."});
  const calls = [];
  const costs = createAiCosts({db,env:{},request:simulatedProvider(retry,calls)});
  const usage = createAiUsage({db,request:(url, options, estimate) =>
    costs.fetch(url,options,{...estimate,...usage.context.getStore(),payer:"user",source:"study"})});
  const provide = stage => async (input, visuals, signal, owner) => {
    assert.equal(owner, userId);
    // This URI is a selector in the app's metering code. The injected transport
    // above handles every endpoint. The standalone process also blocks sockets.
    const response = await usage.fetch("https://api.openai.com/v1/responses", {
      method:"POST", signal, body: JSON.stringify({model:model[stage],input,max_output_tokens:2048})
    });
    return (await response.json()).output_text;
  };
  const service = createStudyJobs({
    db, index:createStudyIndex({db}), tickMs,
    loadSources: async () => [
      ...(await db.listDocuments(userId,courseId)).map(doc => ({
        id:"doc:"+doc.id,name:doc.title,text:doc.text,kind:"text",sourcePages:[]
      })),
      ...(await db.listChatAttachmentGroups(userId,courseId,conversationId)).flatMap(group =>
        group.attachments.map((item,n) => ({...item,id:"attachment:"+group.id+":"+n})))
    ],
    loadVisual:async()=>null, learningInstruction:()=>"Use English.",
    saveQuestion: async q => {
      const attachmentRef = await db.saveChatAttachments(userId,courseId,q.messageId,q.attachments,
        "CHAT#"+q.createdAt+"#"+q.messageId);
      return db.saveStudyMessage({userId,courseId,conversationId,id:q.messageId,studyJobId:q.studyJobId,
        attachmentRef,role:"user",content:q.message,createdAt:q.createdAt});
    },
    finalize:(job,content,interrupted)=>db.saveStudyMessage({userId,courseId,conversationId,
      id:job.assistantId,studyJobId:job.id,role:"assistant",content,interrupted,
      createdAt:new Date(Date.parse(job.createdAt)+1).toISOString()}),
    observe:(job,work)=>usage.runOperation(job.userId,job.id,work),
    plan:provide("plan"),answer:provide("answer"),verify:provide("verify")
  });
  const message = "帮我做这套题";
  const set = detectSet({message,sources:[{...paper,id:"upload:0"}]});
  assert.equal(set.questions.length,10);
  try {
    if (held) for (const slot of [0,1]) assert.ok(await db.studySlot(slot,"fixture",Date.now()+30000,true));
    const created = await service.create({user,course,conversationId,message,mode:"guided",attachments:[paper]},
      set,"sample-request");
    service.start();
    if (held) {
      await delay(slotsHeldMs);
      assert.equal((await service.get(userId,courseId,created.id)).status,"queued");
      for (const slot of [0,1]) assert.ok(await db.studySlot(slot,"fixture",0));
    }
    const deadline = performance.now()+20000;
    let job;
    do {
      await delay(5);
      if (performance.now()>deadline) throw Error("Timeout "+scenario);
      job = await service.get(userId,courseId,created.id);
    } while (["accepting","queued","planning","running"].includes(job.status));
    assert.equal(job.status,"completed",scenario+" ended "+job.status+" "+job.error);
    await service.stop();
    const view = await service.publicJob(job);
    assert.equal(view.completed,10);
    assert.ok(view.questions.every(q=>q.parts.length===2));
    assert.equal((await db.listMessages(userId,courseId,10,conversationId)).filter(m=>m.role==="assistant").length,1);
    const rows = await db.listAiCosts([...new Set([days(job.createdAt),days(job.completedAt)])]);
    assert.equal(rows.length,retry?7:5);
    assert.equal(calls.length,rows.length);
    assert.equal(rows.filter(r=>r.studyRetry).length,retry?2:0);
    assert.ok(rows.every(r=>r.operationId===job.id && r.userId===userId && r.status==="calculated"));
    const simulatedMicros = calls.reduce((sum,c)=>sum+c.micros,0);
    assert.equal(rows.reduce((sum,r)=>sum+r.amountMicros,0),simulatedMicros);
    const allowance = await usage.status(userId);
    assert.equal(allowance.pendingUsd,0);
    assert.equal(allowance.usedUsd,simulatedMicros/1e6);
    for (const stage of ["answer","verify"]) {
      const ids = calls.filter(c=>c.stage===stage).flatMap(c=>c.ids);
      for (const q of view.questions) assert.equal(ids.filter(id=>id===q.id).length,retry&&q.id==="q3"?2:1);
    }
    const time = key => Date.parse(job[key]);
    const queueMs = time("startedAt")-time("createdAt");
    const firstResultMs = time("firstResultAt")-time("createdAt");
    const totalMs = time("completedAt")-time("createdAt");
    assert.ok(queueMs>=0 && queueMs<=firstResultMs && firstResultMs<=totalMs);
    return { scenario,queueMs,firstResultMs,processingMs:totalMs-queueMs,totalMs,
      completed:view.completed,modelCalls:calls.length,simulatedMicros,calls };
  } finally { await service.stop(); }
}

async function run() {
  const scenarios = ["normal","queued","retry"], samples = [];
  for (let round=0;round<=5;round++) {
    for (let k=0;k<scenarios.length;k++) {
      const dir=await fs.mkdtemp(path.join(os.tmpdir(),"sb04-jobs-"));
      try {
        const result=await trial(scenarios[(k+round)%scenarios.length],dir);
        if (round>0) samples.push({round,...result});
      } finally { await fs.rm(dir,{recursive:true,force:true}); }
    }
  }
  console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
    note:"Offline simulation. Provider latency and tokens are fixtures. Queue includes ingestion. Processing includes scheduling, retrieval, generation, review and persistence. No paid requests.",
    providerBillUsd:null, model,latency,slotsHeldMs,tickMs,warmupsPerScenario:1,samples},null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
