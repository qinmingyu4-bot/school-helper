const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { createAiCosts } = require("../lib/ai-costs");
const { createAiUsage, cost } = require("../lib/ai-usage");
const date = "2026-11-20";
const payload = { usage: { input_tokens: 12000, output_tokens: 100, input_tokens_details: {
  cached_tokens: 4000, cache_write_tokens: 7000, cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 }
} }, output: [{ type: "web_search_call" }] };
const url = "https://api.openai.com/v1/responses";
const options = { method: "POST", body: JSON.stringify({ model: "gpt-6.1-sol", input: "PRIVATE_PROMPT" }) };
async function fixture(t, dynamo = false) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-costs-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase(); db.local.file = path.join(dir, "db.json");
  db.dynamo = dynamo ? memoryDynamo().store : null;
  return db;
}

test("cache writes use separate lifetimes, avoid double counting and include tools", () => {
  assert.equal(cost("gpt-6.1-sol", payload), 40900);
  assert.equal(cost("gpt-6-luna", { usage: { prompt_tokens: 1000, completion_tokens: 0,
    prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 500 } } }), 104);
  assert.equal(cost("gpt-6.1-sol", { usage: { input_tokens: 1000, output_tokens: 0,
    input_tokens_details: { cache_write_tokens: 1000 } } }, { cacheTtl: "12h" }), 5000);
  assert.equal(cost("gpt-6.1-sol", { usage: { input_tokens: 300000, output_tokens: 100,
    input_tokens_details: { cache_write_tokens: 300000 } } }), 1501500);
  assert.equal(cost("gpt-6.1-sol", { ...payload, service_tier: "flex" }), null);
  assert.equal(cost("gpt-6.1-sol", { usage: { input_tokens: 1, output_tokens: 0, input_tokens_details: { cached_tokens: 2 } } }), null);
});

for (const dynamo of [false, true]) test(`${dynamo ? 'DynamoDB' : 'local'} ledger captures platform and user calls, survives restart, excludes content`, async (t) => {
  const db = await fixture(t, dynamo);
  let time = Date.parse(date + "T23:59:59Z"), mode = "normal";
  const service = createAiCosts({ db, now: () => time, env: {}, request: async () => {
    assert.ok((await db.listAiCosts([date])).some((r) => r.status === "pending"));
    if (mode === "network") throw new Error("network");
    if (mode === "rejected") return new Response("failure", { status: 429 });
    return Response.json(payload, { headers: { "x-request-id": "req_fixture" } });
  } });
  await service.fetch(url, options, { payer: "platform", source: "academic-calendar" });
  await service.fetch(url, options, { userId: "alice", source: "study" });
  mode = "network";
  await assert.rejects(service.fetch(url, options, { payer: "platform", source: "academic-calendar" }));
  mode = "rejected"; await service.fetch(url, options, { userId: "alice" });
  let report = await service.report(date, date);
  assert.equal(report.calculatedUsd, 0.0818);
  assert.equal(report.platformUsd, 0.0409); assert.equal(report.userUsd, 0.0409);
  assert.equal(report.unknownRequests, 1); assert.equal(report.requests, 4);
  assert.equal(report.official.status, "not_configured");
  assert.equal((await service.report(date, date, "alice")).requests, 2);
  assert.doesNotMatch(JSON.stringify(await db.listAiCosts([date])), /PRIVATE_PROMPT|authorization|input_tokens_details/);
  await db.putAiCost({ id: "crashed", startedAt: new Date(time).toISOString(), status: "pending", amountMicros: null, payer: "platform", source: "health-check", model: "gpt-6-luna" });
  time += 11 * 60000;
  report = await createAiCosts({ db, now: () => time, env: {} }).report(date, date);
  assert.equal(report.unknownRequests, 2); assert.equal(report.calculatedUsd, 0.0818);
});

test("streaming observes trailing usage across chunk boundaries once; cancellation stays unknown", async (t) => {
  const db = await fixture(t);
  const time = Date.parse(date);
  const text = `data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: ${JSON.stringify(payload)}`;
  const service = createAiCosts({ db, now: () => time, env: {}, request: async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(text.slice(0, 30))); c.enqueue(new TextEncoder().encode(text.slice(30))); c.close(); }
  })) });
  const response = await service.fetch(url, { ...options, body: JSON.stringify({ model: "gpt-6.1-sol", stream: true }) });
  assert.equal(await response.text(), text);
  assert.equal((await service.report(date, date)).calculatedUsd, 0.0409);
  const canceled = await service.fetch(url, { ...options, body: JSON.stringify({ model: "gpt-6.1-sol", stream: true }) });
  await canceled.body.cancel();
  const report = await service.report(date, date);
  assert.equal(report.requests, 2); assert.equal(report.unknownRequests, 1);
});

test("account calls outside feature analytics are recorded without double counting or spending platform quota", async (t) => {
  const db = await fixture(t);
  await db.createUser({ id: "alice", membershipTier: "plus", email: "a@example.test" });
  const costs = createAiCosts({ db, env: {}, now: () => Date.parse(date), request: async (url) =>
    url.endsWith("input_tokens") ? Response.json({ input_tokens: 100 }) : Response.json(payload) });
  const usage = createAiUsage({ db, request: (u, o, meta) => costs.fetch(u, o, { ...meta, userId: "alice" }) });
  await usage.run("alice", () => usage.fetch(url, options));
  await costs.fetch(url, options, { payer: "platform", source: "product-help" });
  assert.equal((await usage.status("alice")).usedUsd, 0.0409);
  assert.equal((await costs.report(date, date)).requests, 2);
});

test("persist-before-dispatch fails closed; failed settlement remains durably unresolved", async (t) => {
  const db = await fixture(t); let dispatched = 0;
  const save = db.putAiCost.bind(db);
  db.putAiCost = async () => { throw Error("disk unavailable"); };
  const service = createAiCosts({ db, env: {}, now: () => Date.parse(date), request: async () => { dispatched++; return Response.json(payload); } });
  await assert.rejects(service.fetch(url, options)); assert.equal(dispatched, 0);
  db.putAiCost = async (row) => row.status === "pending" ? save(row) : Promise.reject(Error("disk unavailable"));
  await service.fetch(url, options);
  const report = await service.report(date, date);
  assert.equal(report.storageFailures, 1); assert.equal(report.pendingRequests, 1); assert.equal(report.calculatedUsd, 0);
});

test("official reconciliation is project-scoped, paginated, cached and never added to local amounts", async (t) => {
  const db = await fixture(t); let calls = 0;
  const env = { OPENAI_COSTS_ADMIN_KEY: "secret-test", OPENAI_COSTS_PROJECT_ID: "proj_test", OPENAI_COSTS_API_KEY_ID: "key_test" };
  const service = createAiCosts({ db, env, now: () => Date.parse(date), request: async (u, o) => {
    calls++;
    const parsed = new URL(u);
    assert.equal(parsed.origin, "https://api.openai.com"); assert.equal(parsed.searchParams.get("project_ids"), "proj_test");
    assert.equal(parsed.searchParams.get("api_key_ids"), "key_test"); assert.equal(o.headers.authorization, "Bearer secret-test");
    return Response.json({ data: [{ start_time: Date.parse(date) / 1000, results: [{ amount: { currency: "usd", value: 1.25 }, line_item: "search" }] }],
      has_more: calls === 1, next_page: calls === 1 ? "next" : null });
  } });
  const r = await service.report(date, date); assert.equal(r.official.amountUsd, 2.5); assert.equal(r.calculatedUsd, 0);
  await service.report(date, date); assert.equal(calls, 2); assert.doesNotMatch(JSON.stringify(r), /secret-test/);
  const unavailable = createAiCosts({ db, env, request: async () => new Response("forbidden", { status: 403 }) });
  const stale = (await unavailable.report(date, date)).official;
  assert.equal(stale.status, "available"); assert.equal(stale.stale, true);
});

test("cost periods are inclusive UTC days and all covers collection start", () => {
  const { costWindow } = require("../lib/ai-costs");
  const since = "2024-02-29T13:00:00.000Z", time = Date.parse("2026-11-20T23:59:59Z");
  for (const period of ["7", "30", "90", "180", "365"]) {
    const range = costWindow(period, since, time);
    assert.equal((Date.parse(range.through) - Date.parse(range.from)) / 86400000 + 1, Number(period));
    assert.equal(range.through, "2026-11-20");
  }
  assert.equal(costWindow("all", since, time).from, "2024-02-29");
  assert.throws(() => costWindow("0", since, time), { statusCode: 400 });
});

for (const dynamo of [false, true]) test(`${dynamo ? 'DynamoDB' : 'local'} retains costs beyond one year for all-time totals`, async (t) => {
  const db = await fixture(t, dynamo), since = "2024-02-29T12:00:00Z";
  await db.aiCostSince(since);
  const writes = [];
  if (dynamo) {
    const original = db.dynamo.transactPut.bind(db.dynamo);
    db.dynamo.transactPut = async (rows) => { writes.push(...rows); return original(rows); };
  }
  const make = (id, startedAt, payer, amountMicros) => ({ id, startedAt, payer, amountMicros, status: "calculated", source: "study", model: "gpt-6-luna" });
  await db.putAiCost(make("old", since, "user", 100001));
  await db.putAiCost(make("new", "2026-11-20T12:00:00Z", "platform", 200002));
  const service = createAiCosts({ db, env: {}, now: () => Date.parse("2026-11-20T15:00:00Z") });
  const all = await service.periodReport("all"), year = await service.periodReport("365");
  assert.equal(all.aiCosts.calculatedUsd, 0.300003);
  assert.equal(all.aiCosts.userUsd, 0.100001); assert.equal(all.aiCosts.platformUsd, 0.200002);
  assert.equal(year.aiCosts.calculatedUsd, 0.200002);
  assert.equal(all.from, "2024-02-29");
  assert.ok(writes.every((r) => r.expiresAt === undefined), "Cost records must not expire with activity records");
});

test("refunding incomplete user work preserves independently reported provider costs", async (t) => {
  const db = await fixture(t);
  await db.createUser({ id: "alice", membershipTier: "plus", email: "a@example.test" });
  const costs = createAiCosts({ db, env: {}, now: () => Date.parse(date), request: async (u) => u.endsWith("input_tokens")
    ? Response.json({ input_tokens: 100 }) : Response.json({ ...payload, status: "incomplete" }) });
  const usage = createAiUsage({ db, request: (u, o, meta) => costs.fetch(u, o, { ...meta, userId: "alice" }) });
  await usage.run("alice", () => usage.fetch(url, options));
  assert.equal((await usage.status("alice")).usedUsd, 0, "Incomplete work is refunded to the user");
  assert.equal((await costs.report(date, date)).calculatedUsd, 0.0409, "A user refund cannot erase a provider expense");
});

test('new provider calls retain feature, trigger and operation identity; unmetered generation routes fail before dispatch',async t=>{
  const db=await fixture(t);let calls=0;const service=createAiCosts({db,env:{},request:async()=>{calls++;return Response.json(payload);}});
  await service.fetch(url,options,{source:'mailbox',trigger:'background',action:'background',operationId:'opaque-message-id',userId:'alice'});
  const rows=await db.listAiCosts([new Date().toISOString().slice(0,10)]);
  assert.equal(rows[0].source,'mailbox');assert.equal(rows[0].trigger,'background');assert.equal(rows[0].operationId,'opaque-message-id');
  await assert.rejects(service.fetch('https://api.openai.com/v1/new-generation',options),{statusCode:503});assert.equal(calls,1);
});

for (const dynamo of [false, true]) test("study recovery isolates sibling holds and conserves budget " + (dynamo ? "Dynamo" : "local"), async t => {
  const db = await fixture(t, dynamo);
  const { reconcile } = require("../lib/study-recovery");
  const job = { userId: "alice", courseId: "course", id: "task", interruptions: ["expired"] };
  if (dynamo) await db.dynamo.transactPut([{ pk: "USER#alice", sk: "PROFILE", type: "user", data: { id: "alice" } }]);
  else await db.createUser({ id: "alice", email: "alice@example.test" });
  const day = new Date().toISOString().slice(0, 10);
  const holds = Object.fromEntries(["expired", "live"].map(studyToken => [studyToken, {
    studyToken, operationId: job.id, amount: 10000, account: "a", until: Date.now() + 60000
  }]));
  await db.changeAiUsage("alice", () => ({ periods: { week: { holds: structuredClone(holds), used: 42 } } }));
  await db.changeAiCostControl("guard:" + day, () => ({ holds, spent: 0, userSpent: {}, failures: {} }));
  await db.putAiCost({ id: "expired", operationId: job.id, studyToken: "expired", userId: "alice",
    startedAt: day + "T00:00:00Z", status: "pending", amountMicros: null });
  await db.putAiCost({ id: "retry", studyToken: "next", studyRetry: true, userId: "alice",
    startedAt: day + "T00:01:00Z", status: "calculated", amountMicros: 1234 });
  db.updateStudyJob = async (u, c, id, fn) => fn(structuredClone(job));
  for (let i = 0; i < 2; i++) assert.deepEqual((await reconcile(db, job)).interruptions, []);
  const state = await db.getAiCostControl("guard:" + day);
  assert.deepEqual(Object.keys(state.holds), ["live"]);
  assert.equal(state.userSpent.a, 10000);
  assert.equal(state.spent, 10000);
  const period = (await db.getAiUsage("alice")).periods.week;
  assert.deepEqual(Object.keys(period.holds), ["live"]);
  assert.equal(period.used, 42);
  const report = await createAiCosts({ db, env: {} }).report(day, day);
  assert.equal(report.calculatedUsd, 0.001234);
  assert.equal(report.studyRecovery.unknownInterrupted, 1);
  assert.equal(report.studyRecovery.retryUsd, 0.001234);
});

for (const dynamo of [false, true]) test("retry reporting preserves old rows and counts a late receipt once " + (dynamo ? "Dynamo" : "local"), async t => {
  const db = await fixture(t, dynamo);
  const service = createAiCosts({ db, env: {}, now: () => Date.parse(date + "T12:00:00Z") });
  const base = { userId: "alice", payer: "user", source: "study", model: "gpt-6-luna", operationId: "task",
    studyRetry: true, startedAt: date + "T01:00:00Z", status: "calculated", amountMicros: 6000 };
  await db.putAiCost({ ...base, id: "legacy", studyToken: "old" });
  const pending = { ...base, id: "manual", studyToken: "new", studyAttemptKind: "manual", studyBatchId: "b2",
    status: "pending", amountMicros: null };
  await db.putAiCost(pending);
  await db.markAiCostUnresolved(pending);
  const report = () => service.report(date, date, "alice");
  const before = await report();
  assert.equal(before.studyRecovery.unknownRetries, 1);
  assert.equal(before.studyRecovery.unclassifiedRetries, 1);
  assert.equal(before.studyRecovery.manualRetries, 1);
  assert.equal(before.studyRecovery.retryUsd, 0.006);
  for (let i = 0; i < 2; i++) {
    await db.putAiCost({ ...pending, status: "calculated", amountMicros: 3000, reason: "interrupted" });
    const after = await report();
    assert.equal(after.requests, 2);
    assert.equal(after.calculatedUsd, 0.009);
    assert.equal(after.studyRecovery.retries, 2);
    assert.equal(after.studyRecovery.retryUsd, 0.009);
    assert.equal(after.studyRecovery.unknownRetries, 0);
    assert.equal(after.studyRecovery.manualRetries, 1);
    assert.equal(after.studyRecovery.automaticRetries, 0);
    assert.equal(after.studyRecovery.unclassifiedRetries, 1);
  }
});

for (const streaming of [false, true]) test("tracing preserves duplicate protection after " +
  (streaming ? "a missing stream body" : "an unreadable HTTP error body"), async t => {
  const db = await fixture(t);
  const trace = require("../lib/request-trace");
  const events = [];
  t.mock.method(console, "log", line => events.push(JSON.parse(line)));
  const status = streaming ? 204 : 503;
  let calls = 0;
  const config = { db, env: {}, now: () => Date.parse(date + "T12:00:00Z"), request: async () => {
    calls++;
    const body = streaming ? null : new ReadableStream({ pull(c) { c.error(Error("disconnected")); } });
    return new Response(body, { status, headers: { "x-request-id": "req_pending" } });
  } };
  const input = { ...options, body: JSON.stringify({ ...JSON.parse(options.body), stream: streaming }) };
  const send = () => trace.background("study", "task_" + "1".repeat(40), () =>
    createAiCosts(config).fetch(url, input, { userId: "alice", source: "study", estimateMicros: 3000 }));
  await assert.rejects(send(), streaming ? TypeError : /disconnected/);
  // A lost receipt cannot authorize a second paid dispatch, even after a restart.
  await assert.rejects(send(), { costGuard: true });
  assert.equal(calls, 1);
  const rows = await db.listAiCosts([date]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].providerRequestId, "req_pending");
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].amountMicros, null);
  const callsLogged = events.filter(event => event.costId && event.event !== "meter");
  const pending = events.filter(event => event.event === "meter" && event.stage === "receipt");
  assert.equal(pending.length,1);
  assert.equal(pending[0].reason,"pending");
  assert.equal(pending[0].costId,rows[0].id);
  assert.equal(pending[0].requestId,rows[0].traceId);
  assert.deepEqual(callsLogged.map(event => event.event), ["dispatch", "provider"]);
  assert.ok(callsLogged.every(event => event.costId === rows[0].id && event.requestId === callsLogged[0].requestId));
  assert.equal(callsLogged[1].status, status);
  assert.equal(callsLogged[1].outcome, "failed");
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_PROMPT|disconnected|req_pending/);
  const guard = await db.getAiCostControl("guard:" + date);
  assert.deepEqual(Object.keys(guard.holds), [rows[0].id]);
  assert.equal(guard.holds[rows[0].id].amount, 3000);
  assert.equal(guard.blocked.duplicate, 1);
  assert.equal(guard.spent, 0);
});

for (const [kind, ok] of [["done-only", false], ["truncated", false], ["tool_calls", false], ["stop", true], ["responses", true]]) {
  test("36% allowance, two successive streams: " + kind, async t => {
    const db = await fixture(t), now = () => Date.parse(date + "T12:00:00Z");
    await db.createUser({ id: "alice", email: "alice@example.test" });
    const responses = kind === "responses";
    let calls = 0;
    const costs = createAiCosts({ db, now, env: {}, request: async u => {
      if (u.endsWith("/input_tokens")) return Response.json({ input_tokens: 100 });
      calls++;
      assert.ok((await usage.status("alice")).pendingUsd > 0);
      const packets = responses ? [
        { type: "response.output_text.delta", delta: "part" },
        { type: "response.completed", response: { status: "completed", usage: { input_tokens: 100, output_tokens: 20 } } }
      ] : [
        { choices: [{ delta: { content: "part" } }] },
        ...(["stop", "tool_calls"].includes(kind) ? [{ choices: [{ finish_reason: kind }] }] : []),
        { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } }
      ];
      const text = packets.map(v => "data: " + JSON.stringify(v) + "\n\n").join("");
      return new Response(text + (responses || kind === "truncated" ? "" : "data: [DONE]\n\n"));
    } });
    const usage = createAiUsage({ db, now, request: (u, o, meta) => costs.fetch(u, o, { ...meta, userId: "alice", source: "study" }) });
    await usage.settle(await usage.reserve("alice", 320000), 320000);
    const initial = await usage.status("alice");
    assert.equal(initial.remainingUsd / initial.limitUsd, 0.36);
    for (let n = 1; n <= 2; n++) {
      const response = await usage.run("alice", () => usage.fetch(responses ? url : "https://api.openai.com/v1/chat/completions", {
        method: "POST", requireReportedUsage: true,
        body: JSON.stringify({ model: "gpt-6-luna", stream: true,
          ...(responses ? { input: "sample" } : { messages: [{ role: "user", content: "sample" }] }) })
      }));
      assert.match(await response.text(), /part/);
      const balance = await usage.status("alice"), report = await costs.report(date, date, "alice");
      assert.equal(Math.round(balance.usedUsd * 1e6), 320000 + (ok ? 20 * n : 0));
      assert.equal(balance.pendingUsd, 0);
      assert.equal(balance.estimatedUsd, 0);
      assert.equal(report.calculatedUsd, 20 * n / 1e6);
      assert.equal(report.failedUsd, ok ? 0 : 20 * n / 1e6);
      assert.equal(report.requests, n);
      assert.equal(report.pendingRequests, 0);
      assert.equal(report.unknownRequests, 0);
      assert.equal(Object.keys((await db.getAiCostControl("guard:" + date)).holds).length, 0);
      assert.equal(calls, n);
    }
  });
}

test("stream termination requires a matching completion, and failures stay terminal", () => {
  const { streamResult } = require("../lib/ai-provider-result");
  const stop = { choices: [{ finish_reason: "stop" }] };
  const tool = { choices: [{ finish_reason: "tool_calls" }] };
  const done = "[DONE]";
  const failed = (items, options) => {
    const state = streamResult(options);
    for (const item of items) state.line("data:" + (item === done ? done : JSON.stringify(item)));
    return state.failed;
  };
  assert.equal(failed([stop, done]), false);
  assert.equal(failed([done, stop]), true);
  assert.equal(failed([tool, done]), true);
  assert.equal(failed([tool, done], { tools: [{ type: "function" }] }), false);
  assert.equal(failed([{ choices: [{}, { finish_reason: "stop" }] }, done]), true);
  assert.equal(failed([{ choices: [{ finish_reason: "length" }] }, stop, done]), true);
  assert.equal(failed([{ type: "response.incomplete" }, { type: "response.completed", response: { status: "completed" } }]), true);
  assert.equal(failed([{ type: "response.web_search_call.completed" }, done]), true);
});

test("a large input can be rejected at 36% before dispatch, without a charge or pending hold", async t => {
  const db = await fixture(t), now = () => Date.parse(date + "T12:00:00Z");
  await db.createUser({ id: "alice", email: "alice@example.test" });
  let counts = 0;
  const usage = createAiUsage({ db, now, request: async endpoint => {
    assert.ok(endpoint.endsWith("/input_tokens"), "must stop before dispatch");
    counts++;
    return Response.json({ input_tokens: 2000000 });
  } });
  await usage.settle(await usage.reserve("alice", 320000), 320000);
  const initial = await usage.status("alice");
  assert.equal(initial.remainingUsd / initial.limitUsd, 0.36);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(usage.run("alice", () => usage.fetch(url, {
      method: "POST", body: JSON.stringify({ model: "gpt-6-luna", stream: true, input: "synthetic large input" })
    })), { statusCode: 429, usageError: true });
    assert.deepEqual(await usage.status("alice"), initial);
  }
  assert.equal(counts, 2);
});

for (const kind of ["responses", "chat"]) {
  test("text reply and both ledgers agree at 36% on clean EOF, interrupted and empty replies: " + kind, async t => {
    const { readAiEvents } = require("../lib/ai-reply-stream");
    const now = () => Date.parse(date + "T12:00:00Z");
    const responses = kind === "responses", answer = "中文😀";
    const usageRow = responses ? { input_tokens:100, output_tokens:20 } : { prompt_tokens:100, completion_tokens:20 };
    const first = responses ? {type:"response.output_text.delta", delta:answer} : {choices:[{delta:{content:answer}}]};
    const end = responses ? {type:"response.completed",response:{status:"completed",usage:usageRow}} :
      {choices:[{finish_reason:"stop"}],usage:usageRow};
    const data = obj => "data: " + JSON.stringify(obj);
    const chunk = data(first) + "\r\n\r\n";
    const cases = [
      [chunk + data(end), true],
      [chunk + data(end) + "\n", true],
      [chunk + data(end) + "\r\n\r\n", true],
      [data(end) + "\n\n", false],
      [chunk + data({usage:usageRow}) + "\n\ndata: [DONE]", false],
      [chunk + data({usage:usageRow}) + "\n\ndata: {", false],
      [chunk + data(responses ? {type:"response.incomplete",response:{usage:usageRow}} :
        {choices:[{finish_reason:"length"}],usage:usageRow}), false]
    ];
    for (const [body,ok] of cases) {
      // Start each fault pair at 36% without inheriting another pair's
      // failure cooldown. Do not change the cost guard in this regression.
      const db = await fixture(t), wire = body;
      await db.createUser({id:"alice", email:"alice@example.test"});
      let calls = 0;
      const costs = createAiCosts({ db, now, env:{}, request:async (u,o) => {
        if (u.endsWith("/input_tokens")) return Response.json({ input_tokens:100 });
        assert.equal(o.replyKind, undefined);
        assert.equal(JSON.parse(o.body).replyKind, undefined);
        calls++;
        const bytes = new TextEncoder().encode(wire);
        let i = 0;
        return new Response(new ReadableStream({pull(c) {
          if (i === bytes.length) c.close();
          else c.enqueue(bytes.slice(i, ++i));
        }}));
      }});
      const usage = createAiUsage({db, now, request:(u,o,meta) =>
        costs.fetch(u,o,{...meta,userId:"alice",source:"study"})});
      await usage.settle(await usage.reserve("alice",320000),320000);
      const initial = await usage.status("alice");
      assert.equal(initial.remainingUsd / initial.limitUsd,0.36);
      let paid = 0, failures = 0;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await usage.run("alice", () => usage.fetch(responses ? url : "https://api.openai.com/v1/chat/completions", {
          method:"POST", requireReportedUsage:true, replyKind:kind, body:JSON.stringify({model:"gpt-6-luna", stream:true,
            ...(responses ? {input:"example"} : {messages:[{role:"user",content:"example"}]})})
        }));
        const deltas = [];
        const read = readAiEvents(response,kind,{onDelta:async x => deltas.push(x)});
        if (ok) {
          assert.equal(await read,answer);
          assert.deepEqual(deltas,[answer]);
          paid += 20;
        } else {
          await assert.rejects(read);
          failures += 20;
        }
        const balance = await usage.status("alice"), report = await costs.report(date,date,"alice");
        assert.equal(balance.pendingUsd,0);
        assert.equal(Math.round(balance.usedUsd * 1e6),320000 + paid);
        assert.equal(report.requests,calls);
        assert.equal(Math.round(report.calculatedUsd * 1e6),paid + failures);
        assert.equal(Math.round(report.failedUsd * 1e6),failures);
        assert.equal(report.pendingRequests,0);
      }
      assert.equal(calls,2);
    }
  });
}

for (const kind of ["responses", "chat"]) {
  test("completed and interrupted streams remain distinct before transport EOF: " + kind, async t => {
    const { readAiEvents } = require("../lib/ai-reply-stream");
    const now = () => Date.parse(date + "T12:00:00Z"), seen = [];
    t.mock.method(require("../lib/request-trace"), "dispatch", () => ({
      received() {}, resume() {}, end(state) { seen.push(state); }
    }));
    for (const mode of ["complete", "early", "abort"]) {
      const db = await fixture(t), abort = new AbortController();
      const frames = kind === "responses"
        ? [{type:"response.output_text.delta",delta:"ok"},
           {type:"response.completed",response:{status:"completed",output_text:"ok",usage:{input_tokens:100,output_tokens:20}}}]
        : [{choices:[{delta:{content:"ok"}}]},
           {choices:[{finish_reason:"stop"}],usage:{prompt_tokens:100,completion_tokens:20}}];
      const wire = frames.slice(0,mode === "early" ? 1 : 2).map(x => "data: " + JSON.stringify(x) + "\n\n").join("")
        + (kind === "chat" && mode !== "early" ? "data: [DONE]\n\n" : "");
      let calls = 0;
      const costs = createAiCosts({db, now, env:{}, request:async () => {
        calls++;
        return new Response(new ReadableStream({start(c) {
          c.enqueue(Buffer.from(wire));
          for (let i=0; i<6; i++) c.enqueue(Buffer.from(": ping\n\n"));
        }}));
      }});
      const reply = await costs.fetch(kind === "responses" ? url : "https://api.openai.com/v1/chat/completions",
        {method:"POST",replyKind:kind,signal:abort.signal,body:JSON.stringify({stream:true,model:"gpt-6-luna"})},
        {userId:"alice",source:"study"});
      if (mode === "early") {
        const reader = reply.body.getReader();
        await reader.read();
        await reader.cancel();
      } else {
        assert.equal(await readAiEvents(reply, kind, {onDelta:async () => {
          if (mode === "abort") abort.abort();
        }}), "ok");
      }
      assert.deepEqual(seen.splice(0), [mode === "complete" ? "completed" : "interrupted"]);
      const rows = await db.listAiCosts([date]);
      assert.equal(calls, 1);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].amountMicros, mode === "early" ? null : 20);
      assert.equal(rows[0].status, mode === "early" ? "unknown" : "calculated");
    }
  });
}
