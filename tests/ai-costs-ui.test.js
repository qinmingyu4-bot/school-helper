const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const i18n = require('../public/i18n');
const flush = () => new Promise((resolve) => setImmediate(resolve));
function host() {
  const controls = {}, daily = {}, content = { setAttribute() {} };
  const elements = { '[data-admin-usage-controls]': controls, '[data-admin-usage-content]': content, '[data-admin-daily-cost]': daily };
  return { isConnected: true, controls, content, daily, querySelector: (s) => elements[s] };
}
test('cost range controls are independent, bilingual, and ignore superseded responses', async () => {
  const usage = host(), costs = host(), calls = [], pending = [];
  const root = { querySelector: (s) => s === '[data-admin-costs]' ? costs : usage };
  const context = { StudyBridgeI18n: i18n, document: {}, AbortController };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/admin-usage'), 'utf8'), context);
  const data = { from: '2026-11-14', through: '2026-11-20', since: '2026-11-14T00:00:00Z', activeUsers: 0,
    firstStudy: { reached: 0, eligible: 0 }, retention: { day1: { reached: 0, eligible: 0 }, day7: { reached: 0, eligible: 0 } },
    failed: 0, completed: 0, trend: [{ day: '2026-11-20', activeUsers: 0 }], features: [], aiCosts: { since: '2026-11-14T00:00:00Z', calculatedUsd: 3,
      studyRecovery: { interrupted: 1, retries: 2, automaticRetries: 1, manualRetries: 1, unclassifiedRetries: 0, unknownInterrupted: 1, unknownRetries: 0, interruptedUsd: 0, retryUsd: 0.005 }, userUsd: 1, platformUsd: 2, unknownRequests: 0, pendingRequests: 0, estimatedUsd: 0, sources: [], official: { status: 'not_configured' } } };
  const ui = context.StudyBridgeAdminUsage.create({ root, getAdmin: () => 'owner', api: (path) => {
    calls.push(path);
    if (path.includes('period=90') || path.includes('period=all')) return new Promise(resolve => pending.push(resolve));
    return Promise.resolve(data);
  } });
  i18n.setLanguage('zh-CN', false);
  function checkDayLabels() {
    const expected = new Date(data.through).toLocaleString(i18n.locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' });
    assert.ok(costs.daily.innerHTML.includes(expected));
    assert.ok(usage.content.innerHTML.includes('<li><span>' + expected + '</span>'));
  }
  ui.sync(); await flush();
  checkDayLabels();
  assert.match(costs.content.innerHTML, /重试批次调用 · 2/);
  assert.match(costs.content.innerHTML, /自动重试 1 · 手动重试 1/);
  assert.match(ui.html("costs"), /总 AI 成本/);
  assert.match(costs.daily.innerHTML, /尚未连接官方账单/);
  assert.equal((costs.controls.innerHTML.match(/data-admin-usage-days=/g) || []).length, 6);
  assert.match(costs.content.innerHTML, /总 AI 成本（官方消费）/);
  assert.match(costs.content.innerHTML, /官方账单暂不可用；不以本地估算代替/);
  assert.match(costs.content.innerHTML, /已记录 AI 成本<\/dt><dd>USD\s3\.00/);
  assert.doesNotMatch(costs.content.innerHTML, /总 AI 成本（已记录）|AI 估算成本/);
  assert.equal((usage.controls.innerHTML.match(/data-admin-usage-days=/g) || []).length, 2);
  const choose = (value) => costs.onclick({ target: { closest: () => ({ dataset: { adminUsageDays: value } }) } });
  choose('90'); choose('all');
  pending[1]({ ...data, aiCosts: { ...data.aiCosts, calculatedUsd: 9 } }); await flush();
  pending[0](data); await flush();
  assert.match(costs.content.innerHTML, /已记录 AI 成本<\/dt><dd>USD\s9\.00/);
  assert.doesNotMatch(costs.content.innerHTML, /总 AI 成本（已记录）/);
  assert.equal(calls.filter((s) => s === '/api/admin/usage?days=7').length, 1);
  assert.ok(calls.includes('/api/admin/ai-costs?period=all'));
  i18n.setLanguage('en', false); ui.sync();
  checkDayLabels();
  assert.match(costs.controls.innerHTML, /Last 365 days/);
  assert.match(costs.content.innerHTML, /Requests on retried batches · 2/);
  assert.match(costs.content.innerHTML, /Automatic 1 · Manual 1/);
  assert.match(costs.content.innerHTML, /Total AI cost \(official spend\)/);
  i18n.setLanguage('zh-CN', false);
});

test('official total stays authoritative and historical versus new gaps remain visible',async()=>{
  i18n.setLanguage('zh-CN',false);
  const usage=host(),costs=host(),context={StudyBridgeI18n:i18n,document:{},AbortController};vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/admin-usage'),'utf8'),context);
  const data={from:'2026-11-15',through:'2026-11-21',since:'2026-11-20T13:57:00Z',activeUsers:0,firstStudy:{reached:0,eligible:0},retention:{day1:{reached:0,eligible:0},day7:{reached:0,eligible:0}},failed:0,completed:0,trend:[],features:[],costUsd:0.662639,
    aiCosts:{since:'2026-11-20T13:57:00Z',calculatedUsd:1,userUsd:.2,platformUsd:.8,sources:[],unknownRequests:0,pendingRequests:0,estimatedUsd:0,
      official:{status:'available',amountUsd:15,from:'2026-11-15',through:'2026-11-21',fetchedAt:'2026-11-21T06:00:00Z',stale:true,items:[]},
      reconciliation:{status:'available',attributedUsd:1,historicalUsd:12,transitionDifferenceUsd:3,currentDifferenceUsd:-1,unclassifiedUsd:0,transitionDay:'2026-11-20',features:[],daily:[]}}};
  const ui=context.StudyBridgeAdminUsage.create({root:{querySelector:s=>s==='[data-admin-costs]'?costs:usage},getAdmin:()=> 'owner',api:async()=>data});
  ui.sync();await flush();
  assert.match(costs.content.innerHTML, /总 AI 成本（官方消费）<\/dt><dd>USD.?15\.00/);
  assert.match(costs.content.innerHTML,/历史未归属费用/);assert.match(costs.content.innerHTML,/启用后待核对差额/);
  assert.match(costs.content.innerHTML,/-USD.?1\.00|USD.?-1\.00/);
  assert.match(costs.content.innerHTML,/上次成功同步/);assert.doesNotMatch(usage.content.innerHTML,/0\.662639|AI 估算成本/);
});

test('cost filters keep the daily snapshot until refresh and distinguish zero from missing billing data', async () => {
  i18n.setLanguage('en', false);
  const usage = host(), costs = host(), requests = [];
  const context = { StudyBridgeI18n: i18n, document: {}, AbortController };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/admin-usage'), 'utf8'), context);
  const through = '2026-12-09';
  const days = [
    { day: '2026-12-02', amountUsd: 7.38 },
    { day: through, amountUsd: 0.068667 },
    { day: '2026-12-08', amountUsd: 0.035609 },
    { day: '2026-12-03', amountUsd: 0 }
  ];
  const data = { from: '2026-12-03', through, since: '2026-11-20T00:00:00Z', trend: [], features: [],
    firstStudy: { reached: 0, eligible: 0 }, retention: { day1: { reached: 0, eligible: 0 }, day7: { reached: 0, eligible: 0 } },
    aiCosts: { sources: [], official: { status: 'available', amountUsd: 0.267362, items: [], days,
      fetchedAt: '2026-12-09T04:29:00Z' } } };
  const report = (official) => ({ ...data, aiCosts: { ...data.aiCosts, official: { ...data.aiCosts.official, ...official } } });
  const ui = context.StudyBridgeAdminUsage.create({
    root: { querySelector: (selector) => selector === '[data-admin-costs]' ? costs : usage }, getAdmin: () => 'owner',
    api: (path) => path.includes('/ai-costs?') ? new Promise((resolve, reject) => requests.push({ path, resolve, reject }))
      : Promise.resolve(data)
  });
  const click = (adminUsageDays) => costs.onclick({ target: { closest: () => ({ dataset: { adminUsageDays } }) } });

  ui.sync();
  assert.equal(requests[0].path, '/api/admin/ai-costs?period=7');
  requests[0].resolve(data);
  await flush();
  assert.match(ui.html("costs"), /Today&#39;s AI cost[\s\S]*data-admin-daily-cost[\s\S]*Total AI cost/);
  const initialDaily = costs.daily.innerHTML;
  assert.match(initialDaily, /<strong>USD\s0\.068667<\/strong>/);
  assert.match(initialDaily, /UTC.*Today&#39;s data may be delayed/);
  assert.match(initialDaily, /Retrieved at <time datetime="2026-12-09T04:29:00Z"/);
  assert.match(initialDaily, /2026-12-08.*USD\s0\.035609.*2026-12-03/);
  assert.doesNotMatch(initialDaily, /2026-12-02|billing sync pending/);

  click('30');
  assert.equal(requests[1].path, '/api/admin/ai-costs?period=30');
  assert.equal(costs.daily.innerHTML, initialDaily);
  const newerDays = days.map(row => row.day === through ? { ...row, amountUsd: 0.227345 } : row);
  const newerReport = report({ amountUsd: 0.42604, fetchedAt: '2026-12-09T04:34:00Z', days: newerDays });
  requests[1].resolve({ ...newerReport, from: '2026-11-10', aiCosts: { ...newerReport.aiCosts,
    official: { ...newerReport.aiCosts.official, amountUsd: 26.88107, from: '2026-11-10' } } });
  await flush();
  assert.match(costs.content.innerHTML, /Total AI cost \(official spend\)<\/dt><dd>USD\s26\.88107/);
  assert.equal(costs.daily.innerHTML, initialDaily);

  click('7');
  requests[2].reject(new Error('Range request failed'));
  await flush();
  assert.match(costs.content.innerHTML, /refresh/i);
  assert.equal(costs.daily.innerHTML, initialDaily);
  click('7');
  requests[3].resolve(data);
  await flush();
  assert.equal(costs.daily.innerHTML, initialDaily);

  click();
  requests[4].reject(new Error('Refresh failed'));
  await flush();
  assert.match(costs.daily.innerHTML, /Could not refresh daily costs/);
  assert.match(costs.daily.innerHTML, /<strong>USD\s0\.068667<\/strong>/);
  assert.match(costs.content.innerHTML, /USD\s0\.267362/);

  click();
  requests[5].resolve(newerReport);
  await flush();
  assert.match(costs.daily.innerHTML, /<strong>USD\s0\.227345<\/strong>/);
  assert.match(costs.daily.innerHTML, /Retrieved at <time datetime="2026-12-09T04:34:00Z"/);
  assert.doesNotMatch(costs.daily.innerHTML, /Could not refresh daily costs/);

  click();
  requests[6].resolve(report({ days: days.map(row => row.day === through ? { ...row, amountUsd: 0 } : row) }));
  await flush();
  assert.match(costs.daily.innerHTML, /<strong>USD\s0\.00<\/strong>/);
  assert.doesNotMatch(costs.daily.innerHTML, /billing sync pending/);

  click();
  requests[7].resolve(report({ from: '2026-12-03', through: '2026-12-08', coverageLimited: true, missingDays: 1,
    stale: true, days: days.filter(row => row.day !== through) }));
  await flush();
  assert.match(costs.daily.innerHTML, /<strong>USD\s0\.00<\/strong>/);
  assert.match(costs.daily.innerHTML, /billing sync pending/);
  assert.match(costs.content.innerHTML, /Synced official spend/);
  assert.match(costs.content.innerHTML, /with 1 still missing official data/);

  click('30');
  const nextDay = '2026-12-10';
  requests[8].resolve({ ...report({ through: nextDay, fetchedAt: '2026-12-10T00:05:00Z',
    days: [...newerDays, { day: nextDay, amountUsd: 0.01 }] }), through: nextDay });
  await flush();
  assert.match(costs.daily.innerHTML, /<strong>USD\s0\.01<\/strong>/);
  assert.match(costs.daily.innerHTML, /Retrieved at <time datetime="2026-12-10T00:05:00Z"/);
  i18n.setLanguage('zh-CN', false);
});

function pendingUsage() {
  const costs = host(), usage = host(), requests = [];
  let actor = "owner";
  const context = vm.createContext({ StudyBridgeI18n: i18n, document: {}, AbortController });
  vm.runInContext(fs.readFileSync(require.resolve("../public/admin-usage"), "utf8"), context);
  const view = context.StudyBridgeAdminUsage.create({
    root: { querySelector: selector => selector === "[data-admin-costs]" ? costs : usage },
    getAdmin: () => actor,
    api: (url, { signal }) => new Promise((resolve, reject) => requests.push({ url, signal, resolve, reject }))
  });
  const click = (element, days) => element.onclick({ target: { closest: () => ({ dataset: { adminUsageDays: days } }) } });
  view.sync();
  return { requests, costs, usage, click, swap() { actor = "another"; view.sync(); } };
}

test("same-range refreshes reuse in-flight usage and cost requests and allow retries after failure", async () => {
  const { requests, costs, usage, click } = pendingUsage();
  click(costs); click(usage); click(costs);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(req => !req.signal.aborted));
  requests[0].reject(new Error("offline")); await flush();
  click(costs);
  assert.equal(requests.length, 3);
  click(costs, "30");
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(requests.at(-1).url, "/api/admin/ai-costs?period=30");
});

test("changing administrator resets both reporting periods and ignores detached controls", () => {
  const { requests, costs, usage, click, swap } = pendingUsage();
  click(costs, "all"); click(usage, "30");
  const old = { onclick: costs.onclick };
  swap();
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(requests[3].signal.aborted, true);
  assert.deepEqual(requests.slice(-2).map(r => r.url), ["/api/admin/ai-costs?period=7", "/api/admin/usage?days=7"]);
  click(old, "90");
  assert.equal(requests.length, 6);
});
