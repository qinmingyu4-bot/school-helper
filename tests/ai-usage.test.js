const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { createAiUsage, cost, WEEK } = require("../lib/ai-usage");
const { readEvents } = require("../public/chat-stream");
async function fixture(t, dynamo = false, request) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sb-usage-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase(); db.local.file = path.join(directory, "db.json"); db.dynamo = dynamo ? memoryDynamo().store : null;
  for (const id of ["alice", "bob"]) {
    const user = { id, email: `${id}@example.test`, membershipTier: "standard" };
    if (db.dynamo) await db.dynamo.put(`USER#${id}`, "PROFILE", "user", user); else await db.createUser(user);
  }
  let time = Date.parse("2026-11-06T00:00:00Z"), paid = null;
  const create = () => createAiUsage({ db, now: () => time, entitlement: async () => paid, request });
  return { db, service: create(), create, advance: (ms) => time += ms, paid: (value) => paid = value };
}
for (const dynamo of [false, true]) test(`${dynamo ? "DynamoDB" : "local"} atomic weekly reservations, isolation, upgrades, expiration and durable settlement`, async (t) => {
  const f = await fixture(t, dynamo), s = f.service;
  assert.equal((await s.status("alice")).resetsAt, null);
  assert.equal(await f.db.getAiUsage("alice"), null);
  const claims = await Promise.allSettled(Array.from({ length: 4 }, () => s.reserve("alice", 250000)));
  const tickets = claims.filter((result) => result.status === "fulfilled").map((result) => result.value);
  assert.equal(tickets.length, 2);
  assert.equal((await s.status("alice")).remainingUsd, 0);
  assert.equal((await s.status("bob")).remainingUsd, 0.5);
  await s.settle(tickets[0], 100000); await s.settle(tickets[0], 100000);
  assert.equal((await f.create().status("alice")).usedUsd, 0.1);
  const reset = (await s.status("alice")).resetsAt;
  f.paid("2026-12-06T00:00:00Z");
  assert.equal((await s.status("alice")).limitUsd, 2);
  assert.equal((await s.status("alice")).resetsAt, reset);
  f.paid(null);
  assert.equal((await s.status("alice")).usedUsd, 0.1);
  // A completion crossing the reset remains charged to its original period.
  f.advance(WEEK);
  await s.settle(tickets[1], 200000);
  assert.equal((await s.status("alice")).remainingUsd, 0.5);
  const interrupted = await s.reserve("alice", 10000);
  f.advance(11 * 60000);
  assert.equal((await f.create().status("alice")).estimatedUsd, 0);
  await s.settle(interrupted, 10000);
  assert.equal((await s.status("alice")).usedUsd, 0);
});
test("pricing includes cached input, reasoning totals, long context, searches, containers, images and audio", () => {
  assert.equal(cost("gpt-6.1-sol", { usage: { input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 500 }, output_tokens_details: { reasoning_tokens: 100 } } }), 3050);
  assert.equal(cost("gpt-6.2-sol", { usage: { input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 500 }, output_tokens_details: { reasoning_tokens: 100 } } }), 3050);
  assert.equal(cost("gpt-6.1-terra", { usage: { input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 500 } } }), 1525);
  assert.equal(cost("gpt-6.2-sol", { usage: { prompt_tokens: 300000, completion_tokens: 1000 } }), 1215000);
  assert.equal(cost("gpt-6-luna", { usage: { prompt_tokens: 300000, completion_tokens: 1000 } }), 60750);
  assert.equal(cost("gpt-6.1-sol", { usage: { input_tokens: 0, output_tokens: 0 }, output: [{ type: "web_search_call" }, { type: "code_interpreter_call", container_id: "a" }, { type: "code_interpreter_call", container_id: "a" }] }), 40000);
  assert.equal(cost("gpt-image-2", { usage: { input_tokens_details: { text_tokens: 100, image_tokens: 50 }, output_tokens: 1000 } }), 15450);
  for (const model of ["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"]) {
    assert.equal(cost(model, { usage: { input_tokens_details: { text_tokens: 100, image_tokens: 50 }, output_tokens: 1000 } }), 30900);
  }
  assert.equal(cost("gpt-transcribe", { usage: { seconds: 60 } }), 4500);
});
test("provider admission, actual JSON and trailing stream usage, failed requests and missing usage", async (t) => {
  let kind = "json", calls = 0, body;
  const f = await fixture(t, false, async (url, options) => {
    if (url.endsWith("input_tokens")) return Response.json({ input_tokens: 100 });
    calls++; body = JSON.parse(options.body);
    if (kind === "error") return new Response("Provider error", { status: 400 });
    if (kind === "missing") return Response.json({ output_text: "Answer" });
    if (kind === "stream") {
      const packets = [{ choices: [{ delta: { content: "Answer" } }] }, { choices: [{ finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 50 } }];
      return new Response(packets.map((value) => `data: ${JSON.stringify(value)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    }
    return Response.json({ output_text: "Answer", usage: { input_tokens: 100, output_tokens: 50 } });
  });
  const s = f.service;
  const send = (model = "gpt-6-luna", stream = false) => s.run("alice", () => s.fetch(`https://api.openai.com/v1/${stream ? "chat/completions" : "responses"}`, { method: "POST", body: JSON.stringify({ model, ...(stream ? { stream, messages: [{ role: "user", content: "Hello" }] } : { input: "Hello" }) }) }));
  await (await send()).json(); assert.equal((await s.status("alice")).usedUsd, 0.000035);
  kind = "stream";
  await readEvents(await send("gpt-6-luna", true), ({ data }) => data === "[DONE]" ? false : undefined);
  assert.equal(body.stream_options.include_usage, true);
  assert.equal((await s.status("alice")).usedUsd, 0.00007);
  kind = "json";
  await (await send("gpt-6.2-sol")).json();
  assert.equal(body.model, "gpt-6.2-sol");
  assert.equal((await s.status("alice")).usedUsd, 0.00077);
  kind = "error"; await send(); assert.equal((await s.status("alice")).usedUsd, 0.00077);
  kind = "missing"; await send(); assert.ok((await s.status("alice")).estimatedUsd > 0);
  await assert.rejects(send("unknown-model"), { statusCode: 503 });
  await assert.rejects(s.fetch("https://api.openai.com/v1/responses", { method: "POST", body: '{}' }), { statusCode: 503 });
  const ticket = await s.reserve("alice", Math.round((await s.status("alice")).remainingUsd * 1e6));
  await s.settle(ticket, ticket.amount);
  const before = calls;
  await assert.rejects(send(), { statusCode: 429 }); assert.equal(calls, before);
});
test("Study thinking caps reserve headroom and settle only reported JSON or stream usage", async (t) => {
  let withUsage = true, observed;
  const f = await fixture(t, false, async (url, options) => {
    if (url.endsWith("input_tokens")) return Response.json({ input_tokens: 100 });
    assert.equal(options.requireReportedUsage, undefined, "the internal setting stays out of provider options");
    observed = JSON.parse(options.body);
    if (!observed.stream) return Response.json({
      output_text: "Short answer",
      ...(withUsage ? { usage: { input_tokens: 100, output_tokens: 20 } } : {})
    });
    const packets = [{ choices: [{ delta: { content: "Short answer" } }] }, { choices: [{ finish_reason: "stop" }] }];
    if (withUsage) packets.push({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } });
    return new Response(packets.map(value => `data: ${JSON.stringify(value)}\n\n`).join("") + "data: [DONE]\n\n");
  });
  const s = f.service;
  f.paid("2026-12-06T00:00:00Z");
  for (const stream of [false, true]) for (const reported of [true, false]) {
    withUsage = reported;
    const previous = (await s.status("alice")).usedUsd;
    const response = await s.run("alice", () => s.fetch(`https://api.openai.com/v1/${stream ? "chat/completions" : "responses"}`, {
      method: "POST", requireReportedUsage: true,
      body: JSON.stringify({ model: "gpt-6.2-sol", ...(stream
        ? { stream: true, messages: [{ role: "user", content: "Hello" }], max_completion_tokens: 16384 }
        : { input: "Hello", max_output_tokens: 16384 }) })
    }));
    assert.equal(observed[stream ? "max_completion_tokens" : "max_output_tokens"], 16384);
    await response.text();
    const settled = await s.status("alice");
    assert.equal(Math.round((settled.usedUsd - previous) * 1e6), reported ? 400 : 0);
    assert.equal(settled.pendingUsd, 0);
    assert.equal(settled.estimatedUsd, 0);
  }
});
test("usage UI displays reset, balance, estimates and gated upgrade in both languages", () => {
  const ui = require("../public/i18n"), { markup } = require("../public/ai-usage");
  const data = { tier: "standard", remainingUsd: 0, limitUsd: 0.5, resetsAt: "2026-11-13T00:00:00Z" };
  assert.doesNotMatch(markup(data), /data-usage-upgrade/);
  assert.match(markup({ ...data, canUpgrade: true }), /data-usage-upgrade/);
  assert.match(markup({ ...data, estimatedUsd: 0.01 }), /预估/);
  assert.match(markup(data), /2026/);
  const unlimited = { ...data, unlimited: true, limitUsd: null, remainingUsd: null, pendingUsd: 0.1 };
  assert.match(markup(unlimited), /不限额/);
  assert.doesNotMatch(markup(unlimited), /progress|NaN|data-usage-upgrade|data-usage-plans|已用完|Co-admin/);
  ui.setLanguage("en");
  assert.match(markup(unlimited), /Unlimited/);
  assert.match(markup(data), /Weekly AI allowance/);
  assert.match(markup({ ...data, canUpgrade: true }), /Upgrade to Plus/);
  ui.setLanguage("zh-CN");
});

test("the main menu and Study directory share the allowance and disclosure state", async (t) => {
  const { create } = require("../public/ai-usage");
  const menuBalance = { textContent: "" };
  let directoryBalance = { textContent: "" };
  const disclosures = Array.from({ length: 2 }, () => ({
    open: false, isConnected: true, matches: (selector) => selector === "[data-usage-disclosure]"
  }));
  const handlers = new Map();
  let userId = "student";
  let usage = { userId, remainingUsd: 0.375, limitUsd: 0.5 };
  const view = create({
    getUser: () => ({ id: userId }),
    request: async () => ({ usage }),
    doc: {
      addEventListener: (name, handler) => handlers.set(name, handler),
      querySelectorAll: (selector) => ({
        "[data-usage-disclosure]": disclosures,
        "[data-usage-summary]": [menuBalance, directoryBalance]
      })[selector] || []
    }
  });
  t.after(() => view.stop());
  await view.refresh();
  assert.equal(directoryBalance.textContent, "剩余 75%");
  assert.equal(menuBalance.textContent, directoryBalance.textContent);
  disclosures[1].open = true;
  handlers.get("toggle")({ target: disclosures[1] });
  assert.equal(disclosures[0].open, true);
  disclosures[0].open = false;
  handlers.get("toggle")({ target: disclosures[0] });
  assert.equal(disclosures[1].open, false);
  directoryBalance = { textContent: "" };
  view.sync();
  assert.equal(directoryBalance.textContent, "剩余 75%");
  usage = { ...usage, remainingUsd: 0 };
  await view.refresh(true);
  assert.equal(directoryBalance.textContent, "剩余 0%");
  assert.equal(menuBalance.textContent, directoryBalance.textContent);
  userId = "co-admin";
  usage = { userId, unlimited: true };
  const accountChange = view.refresh();
  assert.equal(directoryBalance.textContent, "—");
  await accountChange;
  assert.equal(directoryBalance.textContent, "不限额");
  assert.equal(menuBalance.textContent, directoryBalance.textContent);
});

for (const dynamo of [false, true]) test(`${dynamo ? "DynamoDB" : "local"} allowance polling is read-only until reconciliation is needed`, async (t) => {
  const f = await fixture(t, dynamo), s = f.service;
  const ticket = await s.reserve("alice", 10000);
  const before = structuredClone(await f.db.getAiUsage("alice"));
  const change = f.db.changeAiUsage.bind(f.db);
  let writes = 0;
  f.db.changeAiUsage = (...args) => { writes++; return change(...args); };
  for (let i = 0; i < 20; i++) assert.equal((await s.status("alice")).pendingUsd, 0.01);
  assert.equal(writes, 0, "unchanged polls must not rewrite the database");
  assert.deepEqual(await f.db.getAiUsage("alice"), before);
  f.advance(11 * 60000);
  assert.equal((await s.status("alice")).estimatedUsd, 0);
  assert.equal(writes, 1, "expired reservations still reconcile durably");
  await s.status("alice"); assert.equal(writes, 1);
  await s.settle(ticket, 10000);
  assert.equal((await s.status("alice")).usedUsd, 0);
  f.advance(WEEK);
  assert.equal((await s.status("alice")).remainingUsd, 0.5);
  const afterReset = writes;
  await s.status("alice"); assert.equal(writes, afterReset);
  assert.equal((await s.status("bob")).resetsAt, null);
});

for (const dynamo of [false, true]) test(`${dynamo ? 'DynamoDB' : 'local'} failed-operation refunds are durable, isolated and idempotent across races`, async t => {
  const f = await fixture(t, dynamo), s = f.service;
  const tickets = await s.runOperation('alice', 'image-job', async () => [await s.reserve('alice', 100000), await s.reserve('alice', 100000)]);
  await s.settle(tickets[0], 70000, null, true);
  const good = await s.reserve('alice', 100000); await s.settle(good, 30000);
  await Promise.all([s.refundOperation('alice', 'image-job'), f.create().refundOperation('alice', 'image-job')]);
  await s.settle(tickets[1], 100000); // A late provider result cannot re-charge a refunded job.
  const status = await f.create().status('alice');
  assert.equal(status.usedUsd, 0.03); assert.equal(status.pendingUsd, 0); assert.equal(status.estimatedUsd, 0);
  assert.equal((await s.status('bob')).remainingUsd, 0.5);
  await assert.rejects(s.runOperation('alice', 'image-job', () => s.reserve('alice', 10000)), { statusCode: 409 });
  f.advance(WEEK);
  await s.refundOperation('alice', 'image-job');
  assert.equal((await s.status('alice')).remainingUsd, 0.5, 'old refunds cannot inflate the new week');
});

test('network failures, invalid JSON and abruptly closed/error streams release reservations', async t => {
  let mode = 'network';
  const f = await fixture(t, false, async url => {
    if (url.endsWith('input_tokens')) return Response.json({ input_tokens: 100 });
    if (mode === 'network') throw new TypeError('connection reset');
    if (mode === 'json') return new Response('broken JSON');
    if (mode === 'failed-json') return Response.json({ status: 'failed', usage: { input_tokens: 100, output_tokens: 50 } });
    if (mode === 'error-stream') return new Response('data: {"type":"error","error":{"message":"internal"}}\n\ndata: [DONE]\n\n');
    return new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');
  });
  const send = stream => f.service.run('alice', () => f.service.fetch('https://api.openai.com/v1/responses', {
    method: 'POST', body: JSON.stringify({ model: 'gpt-6-luna', input: 'test', stream }) }));
  for (mode of ['network', 'json']) await assert.rejects(send(false));
  mode = 'failed-json'; await send(false);
  for (mode of ['truncated', 'error-stream']) await (await send(true)).text();
  const status = await f.service.status('alice');
  assert.equal(status.usedUsd, 0); assert.equal(status.pendingUsd, 0); assert.equal(status.estimatedUsd, 0);
});

test('restart recovery refunds linked creative charges and retries a failed refund without guessing legacy charges', async t => {
  const { createCreativeService } = require('../lib/creative-service');
  const f = await fixture(t), s = f.service;
  const ticket = await s.runOperation('alice', 'restart-job', () => s.reserve('alice', 250000));
  await s.settle(ticket, 120000);
  await f.db.saveCreativeJob({ id: 'restart-job', userId: 'alice', kind: 'image', allowanceVersion: 1,
    status: 'checking', files: [], createdAt: '2026-11-06T00:00:00Z', updatedAt: '2026-11-06T00:01:00Z' });
  let failRefund = true;
  const service = createCreativeService({ db: f.db, refund: job => {
    if (failRefund) { failRefund = false; throw Error('temporary storage failure'); }
    return s.refundCreative(job);
  } });
  await assert.rejects(service.reconcile('alice'));
  assert.equal((await s.status('alice')).usedUsd, 0.12);
  await service.reconcile('alice'); await service.reconcile('alice');
  assert.equal((await s.status('alice')).usedUsd, 0);
  assert.equal((await service.get('alice', 'restart-job')).allowanceRefund.status, 'refunded');
  const good = await s.reserve('alice', 50000); await s.settle(good, 50000, null, true);
  await f.db.saveCreativeJob({ id: 'legacy-job', userId: 'alice', kind: 'image', status: 'failed',
    error: '服务重启中断了生成，请重新提交。', files: [] });
  await service.reconcile('alice');
  assert.equal((await service.get('alice', 'legacy-job')).allowanceRefund.status, 'needs_review');
  assert.equal((await s.status('alice')).usedUsd, 0.05);
});

for (const dynamo of [false, true]) test(`${dynamo ? "DynamoDB" : "local"} clock correction cannot reopen an older allowance or hide pending work`, async t => {
  const f = await fixture(t, dynamo);
  const s = f.service;
  const first = await s.reserve("alice", 400000);
  await s.settle(first, 400000);
  const start = await s.status("alice");
  f.advance(-381);
  assert.deepEqual(await f.create().status("alice"), start);
  await assert.rejects(s.reserve("alice", 100001), error => error.statusCode === 429);
  f.advance(WEEK + 381);
  const hold = await s.reserve("alice", 450000);
  const second = await s.status("alice");
  assert.equal(second.remainingUsd, 0.05);
  f.advance(-1);
  assert.deepEqual(await f.create().status("alice"), second);
  await assert.rejects(s.reserve("alice", 50001), error => error.statusCode === 429);
  await s.settle(hold, 440000);
  f.advance(1);
  assert.equal((await s.status("alice")).remainingUsd, 0.06);
  assert.equal(Object.keys((await f.db.getAiUsage("alice")).periods).length, 2);
  f.advance(WEEK);
  assert.equal((await s.status("alice")).remainingUsd, 0.5);
});

function allowancePanel(t, responses) {
  const { create } = require("../public/ai-usage");
  const summary = {}, panel = { contains: () => false, hasAttribute: name => name === "data-usage-card" }, calls = [];
  const user = { id: "alice", role: "student" };
  const view = create({
    getUser: () => user,
    request: async (path, options) => {
      calls.push(path);
      assert.equal(options.cache, "no-store");
      const response = responses.shift();
      if (typeof response === "number") throw Object.assign(new Error("Please log in first."), { status: response });
      return response;
    },
    doc: {
      addEventListener() {},
      querySelectorAll: selector => ({
        "[data-usage-summary]": [summary], "[data-ai-usage]": [panel]
      })[selector] || []
    }
  });
  t.after(() => view.stop());
  return { view, summary, panel, calls, user };
}

const allowance = { usage: { userId: "alice", tier: "plus", remainingUsd: 1, limitUsd: 5 } };
const workspace = { user: { id: "alice" } };
const readAllowance = "/api/me/ai-usage", checkWorkspace = "/api/me?view=workspace";

test("unlimited sidebar shows one balance and a direct refresh, while metered accounts keep details", async t => {
  const ui = require("../public/i18n");
  t.after(() => ui.setLanguage("zh-CN"));
  const { view, panel } = allowancePanel(t, [{ usage: { userId: "alice", unlimited: true } }, 503, allowance]);
  assert.match(view.disclosureHtml(), /data-usage-card/);
  await view.refresh();
  assert.equal(panel.innerHTML.match(/AI 额度/g)?.length, 1);
  assert.equal(panel.innerHTML.match(/不限额/g)?.length, 1);
  assert.doesNotMatch(panel.innerHTML, /<details|<summary|<progress/);
  assert.match(panel.innerHTML, /data-usage-refresh title="刷新额度"/);
  ui.setLanguage("en");
  assert.match(panel.innerHTML, /Unlimited.*data-usage-refresh title="Refresh allowance"/);
  assert.equal(await view.refresh(true), false);
  assert.match(panel.innerHTML, /<p role="status">/);
  assert.doesNotMatch(panel.innerHTML, /<details/);
  await view.refresh(true);
  assert.match(panel.innerHTML, /<details data-usage-disclosure>[\s\S]*<progress/);
  assert.doesNotMatch(panel.innerHTML, /Unlimited/);
});

test("metered cards keep the tier and balance in one heading and retain all actions", async t => {
  const ui = require("../public/i18n");
  t.after(() => ui.setLanguage("zh-CN"));
  const { view, panel, summary } = allowancePanel(t, [
    { usage: { ...allowance.usage, resetsAt: "2027-01-04T01:30:00Z" } },
    { usage: { ...allowance.usage, tier: "standard", canUpgrade: true, remainingUsd: 0 } }
  ]);
  await view.refresh();
  assert.match(panel.innerHTML, /<summary>.*本周 AI 额度.*Plus.*data-usage-summary/);
  assert.equal(summary.textContent, "剩余 20%");
  assert.doesNotMatch(panel.innerHTML, /ai-usage-title|剩余 20%/);
  assert.match(panel.innerHTML, /<progress max="100" value="20"/);
  assert.match(panel.innerHTML, /恢复时间.*<\/p>/);
  assert.match(panel.innerHTML, /data-usage-plans>查看套餐.*data-usage-refresh title="刷新额度"/);
  ui.setLanguage("en");
  assert.equal(summary.textContent, "Remaining 20%");
  assert.match(panel.innerHTML, /Weekly AI allowance.*Plus/);
  assert.match(panel.innerHTML, /View plans.*title="Refresh allowance"/);
  await view.refresh(true);
  assert.match(panel.innerHTML, /data-usage-upgrade>Upgrade to Plus/);
  assert.match(panel.innerHTML, /Your weekly AI allowance is used up/);
  assert.doesNotMatch(panel.innerHTML, /data-usage-plans/);
});

test("allowance rechecks the same account and retries only once on authorization failures", async t => {
  const { view, panel, calls, summary } = allowancePanel(t, [401, workspace, allowance, 403, workspace, 401]);
  assert.equal(await view.refresh(), true);
  assert.equal(summary.textContent, "剩余 20%");
  assert.doesNotMatch(panel.innerHTML, /Please log in|href="\/login"/);
  assert.equal(await view.refresh(true), false);
  assert.match(panel.innerHTML, /刷新失败，请重试/);
  assert.doesNotMatch(panel.innerHTML, /Please log in|href="\/login"|20%/);
  assert.deepEqual(calls, [...Array(2).fill([readAllowance, checkWorkspace, readAllowance])].flat());
});

test("only a confirmed access failure offers sign-in and recovery clears the warning", async t => {
  const ui = require("../public/i18n");
  t.after(() => ui.setLanguage("zh-CN"));
  const { view, panel, summary } = allowancePanel(t, [allowance, 401, 401, allowance, 403, 403, 401, 503]);
  await view.refresh();
  assert.equal(await view.refresh(true), false);
  assert.equal(summary.textContent, "—");
  assert.match(panel.innerHTML, /登录状态已失效。.*href="\/login".*重新登录/);
  assert.doesNotMatch(panel.innerHTML, /Please log in|20%/);
  ui.setLanguage("en");
  assert.match(panel.innerHTML, /session has expired.*Sign in again/);
  assert.equal(await view.refresh(), true);
  assert.doesNotMatch(panel.innerHTML, /expired|href="\/login"/);
  await view.refresh(true);
  assert.match(panel.innerHTML, /verify your access again.*Sign in again/);
  await view.refresh(true);
  assert.match(panel.innerHTML, /Unable to verify your sign-in status/);
  assert.doesNotMatch(panel.innerHTML, /Sign in again|Please log in/);
});

test("a different account or superseded session check cannot reuse an old allowance", async t => {
  const later = Promise.withResolvers();
  const bob = { usage: { userId: "bob", unlimited: true } };
  const { view, panel, user, calls } = allowancePanel(t, [allowance, 401, {user:{id:"bob"}}, 401, later.promise, bob]);
  await view.refresh();
  await view.refresh(true);
  assert.match(panel.innerHTML, /登录账号已变更/);
  assert.doesNotMatch(panel.innerHTML, /20%/);
  assert.deepEqual(calls, [readAllowance, readAllowance, checkWorkspace]);
  const pending = view.refresh(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1), checkWorkspace);
  user.id = "bob";
  assert.equal(await view.refresh(), true);
  later.resolve(workspace);
  assert.equal(await pending, false);
  assert.equal(calls.length, 6);
  assert.match(panel.innerHTML, /不限额/);
});
