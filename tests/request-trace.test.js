"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const trace = require("../lib/request-trace");

function fixture(t) {
  const records = [];
  t.mock.method(console, "log", text => records.push(JSON.parse(text)));
  return records;
}

function invoke(url, work) {
  const res = new EventEmitter();
  res.setHeader = (name, value) => { if (name === "x-request-id") res.id = value; };
  res.statusCode = 200;
  return trace.request({ method: "POST", url }, res, async () => {
    const result = await work(res);
    res.writableFinished = true;
    res.emit("finish"); res.emit("close");
    return result;
  });
}

test("simultaneous retries have independent identities, phases and storage counters", async t => {
  const events = fixture(t);
  const pairs = await Promise.all(["a","b"].map(letter => invoke("/api/courses/private/study-jobs/private?credential=hidden", async res => {
    const jobId = "task_" + letter.repeat(40);
    trace.link(jobId, "retry");
    const costId = randomUUID();
    await trace.background("study", jobId, async () => {
      trace.attempt({ id: jobId }, { kind: "manual", batchId: "b2", token: "PRIVATE_TOKEN" });
      trace.stage("review");
      await trace.storage(async () => new Promise(resolve => setImmediate(resolve)));
      const report = trace.dispatch(costId);
      report.end("failed", 502);
      trace.outcome(502);
    });
    assert.equal(trace.id(), res.id);
    return { requestId: res.id, jobId, costId };
  })));
  assert.equal(new Set(events.map(e => e.requestId)).size, 4);
  for (const { jobId, requestId, costId } of pairs) {
    const related = events.filter(e => e.jobId === jobId);
    assert.deepEqual(related.map(e => e.event), ["dispatch","provider","job","request"]);
    assert.equal(related[3].requestId, requestId);
    assert.equal(related[3].action, "retry");
    assert.equal(related[3].storageCalls, 0);
    assert.equal(related[2].storageCalls, 1);
    assert.equal(related[2].status, 502);
    assert.equal(related[1].costId, costId);
    assert.equal(related[1].requestId, related[2].requestId);
    assert.equal(related[1].stage, "review");
    assert.equal(related[1].attemptKind, "manual");
    assert.equal(related[1].queueMs, undefined);
  }
  assert.doesNotMatch(JSON.stringify(events), /private|credential|hidden|PRIVATE_TOKEN/);
});

test("separate provider latency, receipt storage and serialization wait without sleeping", async t => {
  const records = fixture(t);
  let ms = 0;
  t.mock.method(performance, "now", () => ms);
  await invoke("/api/courses/general/chat", async () => {
    const report = trace.dispatch(randomUUID());
    ms = 12; report.received();
    await trace.storage(async () => { ms += 100; }, 9);
    report.resume();
    ms += 20; report.end("completed", 200);
  });
  const [, call, summary] = records;
  assert.equal(call.headersMs, 12);
  assert.equal(call.providerMs, 32);
  assert.equal(summary.storageMs, 100);
  assert.equal(summary.storageWaitMs, 3);
  assert.equal(summary.durationMs, 132);
});

test("disconnects, sink errors and disabling instrumentation leave application results intact", async t => {
  const records = fixture(t);
  await invoke("/api/unknown/SECRET", async res => {
    res.emit("close");
    assert.equal(trace.detached(() => trace.id()), undefined);
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].status, 499);
  assert.doesNotMatch(JSON.stringify(records), /SECRET/);
  console.log.mock.mockImplementation(() => { throw Error("logger unavailable"); });
  assert.equal(await invoke("/api/health", async () => { trace.outcome(500); return 123; }), 123);
  const previous = process.env.STUDY_REQUEST_TRACE;
  try {
    process.env.STUDY_REQUEST_TRACE = "off";
    const value = await invoke("/api/courses", async res => {
      assert.equal(res.id, undefined);
      return trace.background("study", "unexpected", async () => {
        assert.equal(trace.id(), undefined);
        return trace.storage(() => 456);
      });
    });
    assert.equal(value, 456);
  } finally {
    if (previous === undefined) delete process.env.STUDY_REQUEST_TRACE;
    else process.env.STUDY_REQUEST_TRACE = previous;
  }
});

test("real HTTP and streaming failures are traceable without logging private input or returning raw errors", {timeout: 25000}, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-trace-"));
  const file = path.join(dir, "db.json");
  const child = spawn(process.execPath, ["--require","./tests/fixtures/echo-ai.js","-e",
    'require("./lib/database").StudyBridgeDatabase.prototype.getCourse = async () => { throw Error("PRIVATE_STORAGE_DETAIL"); }; require("./server");'
  ], {cwd: path.resolve(__dirname, ".."), env: {
    ...process.env, NODE_ENV: "test", PORT: "0", LOCAL_DB_FILE: file, STUDYBRIDGE_DB: "local", LOCAL_DB_BACKUP_DISABLED: "true",
    OPENAI_API_KEY: "TRACE_KEY_PRIVATE", OPENAI_WEB_SEARCH: "false", REQUIRE_INVITE_CODE: "false", REQUIRE_EMAIL_VERIFICATION: "false",
    SESSION_SECRET: "TRACE_SESSION_PRIVATE", SMTP_HOST: "", MAILBOX_SYNC_DISABLED: "true", WEB_PUSH_WORKER_DISABLED: "true"
  }, stdio: ["ignore","pipe","pipe"]});
  let output = "", errors = "";
  const closed = once(child,"close");
  const stop = async () => { if (child.exitCode === null) child.kill(); await closed; };
  t.after(async () => { await stop(); await fs.rm(dir,{recursive:true,force:true}); });
  child.stderr.on("data", chunk => { errors += chunk; });
  const base = await new Promise((resolve,reject) => {
    child.once("error", reject);
    child.once("exit", () => reject(Error("server stopped")));
    child.stdout.on("data", chunk => {
      output += chunk;
      const port = output.match(/localhost:(\d+)/)?.[1];
      if (port) resolve("http://127.0.0.1:" + port);
    });
  });
  const password = "Private-Test-Only-2026!";
  const register = await fetch(base + "/api/auth/register", {method:"POST",headers:{"content-type":"application/json"},
    body: JSON.stringify({email:"trace@example.test",name:"Trace",password,passwordConfirm:password})});
  assert.equal(register.status,201);
  const cookie = register.headers.get("set-cookie").split(";")[0];
  const headers = {cookie, "x-request-id":"CLIENT_FORGED", "content-type":"application/json"};
  const failed = await fetch(base + "/api/courses/PRIVATE_COURSE/messages?token=PRIVATE_QUERY", {headers});
  assert.equal(failed.status,500);
  const data = await failed.json();
  assert.deepEqual(Object.keys(data), ["error"]);
  assert.match(data.error,/刷新/);
  const result = await fetch(base + "/api/courses/general/chat", {method:"POST",headers,
    body: JSON.stringify({message:"STREAM_FAIL_AFTER PRIVATE_TEXT",stream:true,mode:"general"})});
  assert.equal(result.status,200);
  const stream = await result.text();
  assert.match(stream,/event: error/);
  assert.doesNotMatch(stream,/INTERNAL_PROVIDER_DETAIL/);
  await stop();
  const ids = [failed,result].map(r => r.headers.get("x-request-id"));
  assert.equal(new Set(ids).size,2);
  for (const id of ids) assert.match(id,/^[a-f0-9-]{36}$/);
  const events = output.split("\n").filter(line => line.startsWith("{")).map(line => JSON.parse(line));
  const request = id => events.find(e => e.requestId === id && e.event === "request");
  assert.equal(request(ids[0]).status,500);
  assert.equal(request(ids[1]).status,502);
  const charge = events.find(e => e.requestId === ids[1] && e.event === "dispatch");
  assert.equal(charge.stage,"answer");
  const db = JSON.parse(await fs.readFile(file,"utf8"));
  assert.ok(Object.values(db.aiCosts).some(rows => rows[charge.costId]));
  for (const privateValue of ["PRIVATE_", "CLIENT_FORGED", "INTERNAL_PROVIDER_DETAIL", "TRACE_KEY", "TRACE_SESSION",
    "trace@example.test", password, cookie, "STREAM_FAIL_AFTER"]) {
    assert.ok(!(output + errors + data.error).includes(privateValue), "sensitive value appeared in diagnostics");
  }
});
