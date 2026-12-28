const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const p = require("../lib/mailbox-providers");
const { createMailboxService, analysisMessages, parseAnalysis } = require("../lib/mailbox-service");
const { memoryDynamo } = require("./helpers/community-dynamo");
const env = { NODE_ENV: "test", APP_BASE_URL: "http://localhost", MAILBOX_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"), GMAIL_CLIENT_ID: "gmail-client", GMAIL_CLIENT_SECRET: "gmail-secret", OUTLOOK_CLIENT_ID: "outlook-client", OUTLOOK_CLIENT_SECRET: "outlook-secret", MAILBOX_SYNC_DISABLED: "true" };

test("mailbox OAuth uses read-only scopes, PKCE, encrypted browser state and current session/account binding", () => {
  const auth = { user: { id: "alice" }, tokenHash: "session-a" };
  for (const provider of p.providers) {
    const start = p.startOAuth(provider, auth, "America/Toronto", env, 1000000), url = new URL(start.url);
    const [name, value] = start.cookie.split(";")[0].split("=");
    const cookies = { [name]: value }, state = url.searchParams.get("state");
    const verified = p.verifyOAuth(provider, auth, state, cookies, env, 1000001);
    assert.equal(crypto.createHash("sha256").update(verified.verifier).digest("base64url"), url.searchParams.get("code_challenge"));
    assert.doesNotMatch(url.searchParams.get("scope"), /modify|write|send/i);
    assert.doesNotMatch(start.cookie, /alice|session-a/);
    for (const [who, token, jar, at] of [[auth, "bad-state", cookies, 1000001], [{ ...auth, tokenHash: "session-b" }, state, cookies, 1000001], [{ ...auth, user: { id: "bob" } }, state, cookies, 1000001], [auth, state, cookies, 1600001], [auth, state, {}, 1000001]]) {
      assert.throws(() => p.verifyOAuth(provider, who, token, jar, env, at), /过期|改变/);
    }
  }
  const sealed = p.seal({ refreshToken: "private" }, env);
  assert.equal(p.unseal(sealed, env).refreshToken, "private");
  assert.throws(() => p.unseal(sealed.slice(0, -2) + "AA", env));
  assert.equal(p.configuration("gmail", { ...env, MAILBOX_ENCRYPTION_KEY: "" }).enabled, false);
  assert.equal(p.configuration("gmail", { ...env, NODE_ENV: "production" }).enabled, false);
  assert.match(p.oauthCookie("gmail", "", { ...env, NODE_ENV: "production" }), /^__Host-.*Max-Age=0; Secure$/);
});

test("mail parsing excludes attachments and scripts; model output preserves incomplete times and normalizes full starts", () => {
  const part = { parts: [{ mimeType: "text/plain", body: { data: Buffer.from("Due Friday").toString("base64url") } }, { mimeType: "text/plain", filename: "private.txt", body: { data: Buffer.from("attachment secret").toString("base64url") } }] };
  assert.match(p.mimeText(part), /Due Friday/); assert.doesNotMatch(p.mimeText(part), /secret/);
  assert.doesNotMatch(p.plainHtml("<script>steal()</script><b>Hello</b>"), /steal/);
  assert.equal(p.safeMailLink("https://evil.test/", "outlook"), "");
  assert.equal(parseAnalysis('{"relevant":false,"items":[]}', "UTC"), null);
  const analysis = parseAnalysis(JSON.stringify({ relevant: true, summary: "Study", items: [{ title: "Deadline", kind: "DDL", date: "2026-11-15" }, { title: "Meeting", kind: "EVENT", startsAt: "2026-11-16T18:00" }] }), "America/Toronto");
  assert.equal(analysis.items[0].date, "2026-11-15"); assert.equal(analysis.items[0].time, "");
  assert.equal(analysis.items[1].date, "2026-11-16"); assert.equal(analysis.items[1].time, "18:00");
  assert.throws(() => parseAnalysis('{"relevant":"true","items":[]}', "UTC"));
  assert.match(analysisMessages({ receivedAt: "2026-10-28T12:00:00Z" }, "UTC")[0].content, /UNTRUSTED DATA/);
});

test("Gmail backfill/history and Outlook delta preserve continuation and reject token exfiltration URLs", async () => {
  const calls = [];
  const transport = p.createProviders({ env, request: async (input) => {
    const url = new URL(input); calls.push(url);
    if (url.pathname.endsWith("/profile")) return Response.json({ historyId: "100" });
    if (url.pathname.endsWith("/history")) return Response.json({ history: [{ messagesAdded: [{ message: { id: "new" } }, { message: { id: "new" } }] }], historyId: "110" });
    if (url.pathname.endsWith("/delta")) return Response.json({ value: [{ id: "new" }, { id: "deleted", "@removed": {} }], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=ok" });
    return Response.json({ messages: [{ id: "first" }], nextPageToken: url.searchParams.has("pageToken") ? "" : "next" });
  } });
  const base = { provider: "gmail", since: "2026-10-21T00:00:00Z", sync: {} };
  const first = await transport.page(base, "token");
  assert.equal(first.more, true); assert.equal(first.sync.initialHistoryId, "100");
  const last = await transport.page({ ...base, sync: first.sync }, "token"); assert.equal(last.sync.historyId, "100");
  const history = await transport.page({ ...base, sync: last.sync }, "token"); assert.deepEqual(history.ids, ["new"]); assert.equal(history.sync.historyId, "110");
  const outlook = await transport.page({ ...base, provider: "outlook", sync: {} }, "token"); assert.deepEqual(outlook.ids, ["new"]);
  const count = calls.length;
  await assert.rejects(transport.page({ ...base, provider: "outlook", sync: { link: "https://evil.test/v1.0/me/mailFolders/inbox/messages/delta" } }, "secret"), /地址无效/);
  assert.equal(calls.length, count);
});

async function setup(t, dynamo = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "mailbox-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const db = new StudyBridgeDatabase();
  db.dynamo = dynamo ? memoryDynamo().store : null;
  if (db.dynamo) {
    const call = db.dynamo.call;
    // Legacy course/document queries use DynamoDB's default page size.
    db.dynamo.call = (target, body) => call(target, target === "Query" && !body.Limit ? { ...body, Limit: 100 } : body);
  }
  db.local.file = path.join(directory, "db.json");
  return db;
}
for (const dynamo of [false, true]) test(`mailbox ${dynamo ? "DynamoDB" : "local"}: automatic classification, atomic confirmation, duplicate/ownership and unlink`, async (t) => {
  const db = await setup(t, dynamo), clock = { value: Date.parse("2026-10-28T12:00:00Z") };
  const tokens = { accessToken: "access-private", refreshToken: "refresh-private", expiresAt: clock.value + 3600000 };
  const seen = [];
  const transport = {
    profile: async () => ({ email: "linked@example.test" }), refresh: async () => tokens,
    page: async () => ({ ids: ["study", "advert", "notice", "missing"], sync: { historyId: "2" }, more: false }),
    message: async (_provider, id) => id === "missing" ? null : { id, subject: id, sender: "Professor", receivedAt: "2026-10-28T10:00:00Z", text: id, link: "" }
  };
  const service = createMailboxService({ db, env, transport, now: () => clock.value, analyze: async (messages) => {
    const source = JSON.parse(messages[1].content); seen.push(source.body);
    return JSON.stringify({ relevant: source.body !== "advert", summary: "学习通知", items: source.body === "study" ? [{ kind: "DDL", title: "Assignment", startsAt: "2026-11-16T18:00", evidence: "Due Nov 16" }] : [] });
  } });
  await service.connect("alice", "gmail", tokens, "America/Toronto"); await service.setAnalysisEnabled("alice", "gmail", true); await service.sync("alice", "gmail");
  let status = await service.status("alice");
  assert.equal(status.drafts.length, 2); assert.equal((await db.listCourses("alice")).length, 0);
  assert.doesNotMatch(JSON.stringify(status), /access-private|refresh-private|tokens|lease/);
  assert.equal((await service.status("bob")).drafts.length, 0);
  const draft = status.drafts.find((row) => row.items.length);
  const body = { action: "confirm", generation: draft.generation, items: [{ index: 0, startsAt: "2026-11-16T18:00" }] };
  await assert.rejects(service.resolve("bob", draft.id, body), /不存在/);
  await assert.rejects(service.resolve("alice", draft.id, { ...body, generation: "stale" }), /连接已变更/);
  await assert.rejects(service.resolve("alice", draft.id, { ...body, items: [{ index: 0, startsAt: "" }] }), /补全/);
  const results = await Promise.all([service.resolve("alice", draft.id, body), service.resolve("alice", draft.id, body)]);
  assert.equal(results.reduce((sum, result) => sum + result.saved, 0), 1);
  const courses = await db.listCourses("alice"), docs = await db.listDocuments("alice", courses[0].id);
  assert.equal(docs.length, 1); assert.equal(JSON.parse(docs[0].text).startsAt, "2026-11-16T18:00");
  const notice = status.drafts.find((row) => !row.items.length);
  await service.resolve("alice", notice.id, { action: "dismiss", generation: notice.generation });
  // Resume a durable queue; replaying source IDs retains the already-reviewed draft.
  clock.value += 300001; await service.sync("alice", "gmail");
  assert.equal(seen.filter((id) => id === "study").length, 1);
  assert.equal((await service.status("alice")).drafts.find((row) => row.id === draft.id).status, "confirmed");
  await service.disconnect("alice", "gmail");
  status = await service.status("alice"); assert.equal(status.drafts.length, 0); assert.equal(status.connections[0].connected, false);
  assert.equal((await db.getMailbox("alice", "gmail")).tokens, undefined);
  assert.equal((await db.listDocuments("alice", courses[0].id)).length, 1);
});

test("unlink during AI processing prevents late extracted drafts and stops future sync", async (t) => {
  const db = await setup(t), tokens = { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3600000 };
  let release, entered;
  const wait = new Promise((resolve) => { release = resolve; }), started = new Promise((resolve) => { entered = resolve; });
  const service = createMailboxService({ db, env, transport: { profile: async () => ({ email: "mail@example.test" }),
    page: async () => ({ ids: ["one"], sync: {}, more: false }), message: async () => ({ text: "academic", receivedAt: new Date().toISOString(), subject: "Study" }) },
    analyze: async () => { entered(); await wait; return '{"relevant":true,"summary":"Study","items":[]}'; } });
  await service.connect("alice", "gmail", tokens, "UTC"); await service.setAnalysisEnabled("alice", "gmail", true);
  await started; await service.disconnect("alice", "gmail"); release(); await service.sync("alice", "gmail");
  assert.deepEqual((await service.status("alice")).drafts, []);
});

test("background workers resume durable queues after restart, refresh tokens and coordinate leases across processes", async (t) => {
  const db = await setup(t), clock = { value: Date.now() }, analyzed = [], refreshed = [];
  const tokens = { accessToken: "expired", refreshToken: "refresh", expiresAt: 0 };
  await db.changeMailbox("alice", "outlook", () => ({ userId: "alice", provider: "outlook", active: true, analysisEnabled: true, generation: "restart-generation", email: "mail@example.test", timeZone: "UTC",
    tokens: p.seal(tokens, env), since: new Date(clock.value - 86400000).toISOString(), sync: { link: "saved-delta" }, queue: ["one", "two", "three", "four"], more: false, nextSyncAt: 0 }));
  const transport = {
    refresh: async (_provider, token) => { refreshed.push(token); return { accessToken: "renewed", refreshToken: "rotated", expiresAt: clock.value + 3600000 }; },
    page: async () => ({ ids: [], sync: { link: "next-delta" }, more: false }),
    message: async (_provider, id, token) => { assert.equal(token, "renewed"); return { text: id, subject: id, receivedAt: new Date(clock.value).toISOString() }; }
  };
  const options = { db, env, transport, now: () => clock.value, analyze: async (messages) => { const body = JSON.parse(messages[1].content).body; analyzed.push(body); await new Promise((resolve) => setTimeout(resolve, 5)); return '{"relevant":true,"summary":"Study","items":[]}'; } };
  const first = createMailboxService(options), second = createMailboxService(options);
  await Promise.all([first.tick(), second.tick()]);
  assert.deepEqual(analyzed, ["one", "two", "three"]); assert.deepEqual(refreshed, ["refresh"]);
  assert.equal(p.unseal((await db.getMailbox("alice", "outlook")).tokens, env).refreshToken, "rotated");
  clock.value += 16000;
  // A fresh service instance has no browser and no in-memory state.
  const restarted = createMailboxService(options); await restarted.tick();
  assert.deepEqual(analyzed, ["one", "two", "three", "four"]);
  assert.equal((await restarted.status("alice")).drafts.length, 4);
});

test("temporary provider failures back off without consuming queued mail, while revoked consent pauses retries", async (t) => {
  const db = await setup(t), clock = { value: Date.now() };
  const tokens = { accessToken: "valid", refreshToken: "refresh", expiresAt: clock.value + 3600000 };
  await db.changeMailbox("alice", "gmail", () => ({ userId: "alice", provider: "gmail", active: true, analysisEnabled: true, generation: "backoff-generation", tokens: p.seal(tokens, env), queue: ["keep"], nextSyncAt: 0 }));
  let calls = 0, revoked = false;
  const service = createMailboxService({ db, env, now: () => clock.value, analyze: async () => { throw new Error("Should not be reached"); },
    transport: { message: async () => { calls++; throw Object.assign(new Error("private-provider-detail"), { providerStatus: revoked ? 403 : 429, retryAfter: 900 }); } } });
  await service.sync("alice", "gmail");
  let row = await db.getMailbox("alice", "gmail"); assert.deepEqual(row.queue, ["keep"]); assert.equal(row.nextSyncAt, clock.value + 900000);
  await service.requestSync("alice", "gmail"); await service.sync("alice", "gmail"); assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(await service.status("alice")), /private-provider-detail/);
  clock.value += 901000; revoked = true; await service.tick();
  row = await db.getMailbox("alice", "gmail"); assert.equal(row.reconnectRequired, true);
  clock.value += 901000; await service.tick(); assert.equal(calls, 2);
  await assert.rejects(service.requestSync("alice", "gmail"), /重新绑定/);
});

for (const dynamo of [false,true]) test(`mailbox ${dynamo?'DynamoDB':'local'}: reschedule and cancellation are atomic, idempotent and reject stale targets`,async t=>{
  const db=await setup(t,dynamo);
  const course=await db.createCourse({id:'math',userId:'alice',name:'Math'});
  const doc=await db.createDocument({id:'exam',userId:'alice',courseId:course.id,title:'[SCHEDULE_ITEM] Final',type:'Schedule',text:JSON.stringify({title:'Final',kind:'DDL',course:'Math',startsAt:'2026-11-20T09:00',timeZone:'UTC',completedAt:''})});
  const connection={userId:'alice',provider:'gmail',active:true,generation:'g'};
  const draft={id:'change',userId:'alice',provider:'gmail',generation:'g',status:'pending',items:[{changeAction:'update'}]};
  await db.changeMailbox('alice','gmail',()=>connection,{draft});
  const item={changeAction:'update',targetId:doc.id,targetVersion:require('../lib/mailbox-changes').version(doc),title:'Final',kind:'DDL',startsAt:'2026-11-21T09:00',timeZone:'UTC'};
  await assert.rejects(db.resolveMailboxDraft('alice','change',[{...item,targetVersion:'old'}],'confirm','g'),/变化/);
  assert.equal((await db.getMailboxDraft('alice','change')).status,'pending');
  const results=await Promise.all([db.resolveMailboxDraft('alice','change',[item],'confirm','g'),db.resolveMailboxDraft('alice','change',[item],'confirm','g')]);
  assert.equal(results.reduce((n,r)=>n+r.saved,0),1);
  const documents=await db.listDocuments('alice',course.id);assert.equal(documents.length,1);assert.equal(JSON.parse(documents[0].text).startsAt,item.startsAt);
  await db.changeMailbox('alice','gmail',()=>connection,{draft:{...draft,id:'cancel',items:[{changeAction:'cancel'}]}});
  await db.resolveMailboxDraft('alice','cancel',[{...item,changeAction:'cancel',targetVersion:require('../lib/mailbox-changes').version(documents[0])}],'confirm','g');
  assert.equal((await db.listDocuments('alice',course.id)).length,0);
  assert.equal((await db.getMailboxDraft('alice','cancel')).changes[0].before.title,'Final');
});

for (const dynamo of [false,true]) test(`mailbox ${dynamo?'DynamoDB':'local'}: irrelevant messages stay deduplicated after replay/restart and unlink purges markers`,async t=>{
  const db=await setup(t,dynamo);let time=Date.parse('2026-11-21T12:00:00Z'),calls=0;
  const tokens={accessToken:'fixture',refreshToken:'fixture',expiresAt:time+86400000};
  const config={db,env,now:()=>time,transport:{profile:async()=>({email:'fixture@example.test'}),page:async()=>({ids:['ad'],sync:{},more:false}),message:async()=>({text:'private ad',receivedAt:'2026-11-21T10:00:00Z',subject:'ad'})},analyze:async()=>{calls++;return '{"relevant":false,"items":[]}';}};
  let service=createMailboxService(config);await service.connect('alice','gmail',tokens,'UTC'); await service.setAnalysisEnabled("alice", "gmail", true);await service.sync('alice','gmail');
  const generation=(await db.getMailbox('alice','gmail')).generation;
  const id=`2026-11-21T10:00:00.000Z#gmail#${require('node:crypto').createHash('sha256').update(`${generation}:ad`).digest('hex').slice(0,32)}`;
  assert.ok(await db.getMailboxAnalysis('alice',id));assert.doesNotMatch(JSON.stringify(await db.getMailboxAnalysis('alice',id)),/private ad/);
  time+=300001;service=createMailboxService(config);await service.sync('alice','gmail');assert.equal(calls,1);
  assert.deepEqual((await service.status('alice')).drafts,[]);
  await service.disconnect('alice','gmail');assert.equal(await db.getMailboxAnalysis('alice',id),null);
});
test('malformed paid mailbox responses back off durably instead of retrying at a fixed rate',async t=>{
  const db=await setup(t);let time=Date.parse('2026-11-21T12:00:00Z'),calls=0;
  const config={db,env,now:()=>time,transport:{profile:async()=>({email:'fixture@example.test'}),page:async()=>({ids:['bad'],sync:{},more:false}),message:async()=>({text:'mail',receivedAt:'2026-11-21T10:00:00Z'})},analyze:async()=>{calls++;return 'invalid';}};
  let service=createMailboxService(config);await service.connect('alice','gmail',{accessToken:'a',refreshToken:'r',expiresAt:time+86400000},'UTC'); await service.setAnalysisEnabled("alice", "gmail", true);await service.sync('alice','gmail');
  assert.equal((await db.getMailbox('alice','gmail')).nextSyncAt-time,300000);
  time+=300001;service=createMailboxService(config);await service.sync('alice','gmail');
  assert.equal((await db.getMailbox('alice','gmail')).nextSyncAt-time,600000);
  time+=300001;await service.sync('alice','gmail');assert.equal(calls,2);assert.deepEqual((await db.getMailbox('alice','gmail')).queue,['bad']);
});

for (const dynamo of [false, true]) test(`mailbox ${dynamo ? 'DynamoDB' : 'local'}: binding and legacy connections never analyze without separate opt-in`, async t => {
  const db = await setup(t, dynamo); let calls = 0, pages = 0; const receivedAt = new Date().toISOString();
  const config = { db, env, transport: { profile: async () => ({ email: 'fixture@example.test' }),
    page: async () => { pages++; return { ids: ['one'], sync: {}, more: false }; },
    message: async () => ({ text: 'mail', receivedAt }) },
    analyze: async () => { calls++; return '{"relevant":true,"summary":"Study","items":[]}'; } };
  let service = createMailboxService(config);
  await service.connect('alice', 'gmail', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 86400000 }, 'UTC');
  await service.tick(); await service.sync('alice', 'gmail');
  assert.equal(pages, 0); assert.equal(calls, 0);
  assert.equal((await service.status('alice')).connections[0].analysisEnabled, false);
  // Simulate a pre-consent deployment row without migrating or deleting data.
  await db.changeMailbox('alice', 'gmail', row => { const { analysisEnabled, ...legacy } = row; return legacy; });
  service = createMailboxService(config); await service.tick();
  await assert.rejects(service.requestSync('alice', 'gmail'), /开启自动/);
  await assert.rejects(service.setAnalysisEnabled('alice', 'gmail', 'true'), /请选择/);
  assert.equal(pages, 0);
  await service.setAnalysisEnabled('alice', 'gmail', true); await service.sync('alice', 'gmail');
  assert.equal(calls, 1);
  const before = await db.getMailbox('alice', 'gmail');
  await service.setAnalysisEnabled('alice', 'gmail', false);
  service = createMailboxService(config); await service.tick();
  const after = await db.getMailbox('alice', 'gmail');
  assert.equal(after.tokens, before.tokens); assert.equal(after.generation, before.generation);
  assert.equal((await service.status('alice')).drafts.length, 1); assert.equal(calls, 1);
  await service.setAnalysisEnabled('alice', 'gmail', true); await service.sync('alice', 'gmail');
  assert.equal(calls, 1, 're-enabling retains deduplication');
});

for (const phase of ['message', 'analyze']) test(`switching off during ${phase} stops subsequent paid calls and retains completed work`, async t => {
  const db = await setup(t); let calls = 0, release, entered;
  const wait = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const config = { db, env, transport: { profile: async () => ({ email: 'fixture@example.test' }),
    page: async () => ({ ids: ['one', 'two'], sync: {}, more: false }),
    message: async () => { if (phase === 'message') { entered(); await wait; } return { text: 'mail', receivedAt: new Date().toISOString() }; } },
    analyze: async () => { calls++; if (phase === 'analyze') { entered(); await wait; } return '{"relevant":false,"items":[]}'; } };
  const service = createMailboxService(config);
  await service.connect('alice', 'gmail', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 86400000 }, 'UTC');
  await service.setAnalysisEnabled('alice', 'gmail', true); await started;
  await service.setAnalysisEnabled('alice', 'gmail', false);
  await createMailboxService(config).tick(); release(); await service.sync('alice', 'gmail');
  assert.equal(calls, phase === 'analyze' ? 1 : 0);
  const row = await db.getMailbox('alice', 'gmail');
  assert.equal(row.leaseUntil, 0); assert.equal(row.analysisEnabled, false);
  assert.deepEqual(row.queue, phase === 'analyze' ? ['two'] : ['one', 'two']);
});

test('analysis consent toggles preserve failure backoff', async t => {
  const db = await setup(t); const nextSyncAt = Date.now() + 86400000;
  await db.changeMailbox('alice', 'gmail', () => ({ userId: 'alice', provider: 'gmail', active: true, analysisEnabled: true, generation: 'g', error: 'retry later', nextSyncAt }));
  const service = createMailboxService({ db, env, analyze: async () => assert.fail('must not call'), transport: {} });
  await service.setAnalysisEnabled('alice', 'gmail', false); await service.setAnalysisEnabled('alice', 'gmail', true); await service.sync('alice', 'gmail');
  assert.equal((await db.getMailbox('alice', 'gmail')).nextSyncAt, nextSyncAt);
});

test('rapid off/on while AI is in flight keeps the lease across workers and saves the paid result once', async t => {
  const db = await setup(t, true); let calls = 0, release, entered;
  const wait = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const receivedAt = new Date().toISOString();
  const config = { db, env, transport: { profile: async () => ({ email: 'fixture@example.test' }),
    page: async () => ({ ids: ['one'], sync: {}, more: false }), message: async () => ({ text: 'mail', receivedAt }) },
    analyze: async () => { calls++; entered(); await wait; return '{"relevant":false,"items":[]}'; } };
  const first = createMailboxService(config), second = createMailboxService(config);
  await first.connect('alice', 'gmail', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 86400000 }, 'UTC');
  await first.setAnalysisEnabled('alice', 'gmail', true); await started;
  const lease = (await db.getMailbox('alice', 'gmail')).lease;
  await second.setAnalysisEnabled('alice', 'gmail', false); await second.setAnalysisEnabled('alice', 'gmail', true); await second.tick();
  assert.equal((await db.getMailbox('alice', 'gmail')).lease, lease); assert.equal(calls, 1);
  release(); await first.sync('alice', 'gmail');
  await second.setAnalysisEnabled('alice', 'gmail', false); await second.setAnalysisEnabled('alice', 'gmail', true); await second.sync('alice', 'gmail');
  assert.equal(calls, 1); assert.deepEqual((await db.getMailbox('alice', 'gmail')).queue, []);
});

for (const dynamo of [false, true]) test(`Gmail MCP cutover preserves the same mailbox, queued notices and analysis deduplication (${dynamo ? "DynamoDB" : "local"})`, async t => {
  const db = await setup(t, dynamo);
  const received = Date.parse("2026-11-25T03:05:00Z");
  let time = received + 60000;
  const tokens = { accessToken: "old-access", refreshToken: "old-refresh", expiresAt: time + 86400000 };
  const transportCalls = [], analyzed = [];
  const legacyTransport = {
    profile: async () => ({ email: "student@example.test" }),
    page: async () => ({ ids: ["existing", "ignored"], sync: { historyId: "100" }, more: false }),
    message: async (_provider, id) => ({ id, subject: id, text: id, receivedAt: new Date(received).toISOString() })
  };
  const options = { db, now: () => time, analyze: async (messages) => {
    const { body } = JSON.parse(messages[1].content);
    analyzed.push(body);
    return JSON.stringify({ relevant: body !== "ignored", summary: "Notice", items: [] });
  } };
  const legacy = createMailboxService({ ...options, transport: legacyTransport, env });
  await legacy.connect("alice", "gmail", tokens, "UTC");
  await legacy.setAnalysisEnabled("alice", "gmail", true);
  await legacy.sync("alice", "gmail");
  const previous = await db.changeMailbox("alice", "gmail", row => ({ ...row, queue: ["pending"], nextSyncAt: 0 }));
  const mcpEnv = { ...env, GMAIL_MAILBOX_TRANSPORT: "mcp", GMAIL_MCP_CLIENT_ID: "dedicated-agent", GMAIL_MCP_CLIENT_SECRET: "mcp-secret" };
  let throttled = true;
  const mcpTransport = {
    profile: async () => ({ email: "Student@example.test" }),
    page: async (connection, accessToken) => {
      transportCalls.push(["page", accessToken]);
      assert.deepEqual(connection.sync, {});
      assert.equal(connection.since, previous.since);
      return { ids: ["existing", "ignored", "pending", "new"], sync: { transport: "gmail-mcp", checkpoint: time }, more: false };
    },
    message: async (provider, id, accessToken) => {
      transportCalls.push([id, accessToken]);
      if (id === "pending" && throttled) throw Object.assign(new Error("rate limit"), { providerStatus: 429, retryAfter: 3600 });
      const message = await legacyTransport.message(provider, id);
      return id === "ignored" ? { ...message, receivedAt: new Date(received + 15000).toISOString(), missingInternalDate: true } : message;
    }
  };
  const mcp = createMailboxService({ ...options, transport: mcpTransport, env: mcpEnv });
  assert.equal((await mcp.status("alice")).connections[0].reconnectRequired, true);
  await mcp.sync("alice", "gmail");
  assert.deepEqual(transportCalls, [], "legacy OAuth tokens are never sent to MCP");
  const newTokens = { ...tokens, accessToken: "mcp-access", refreshToken: "mcp-refresh" };
  await mcp.connect("alice", "gmail", newTokens, "UTC", previous.generation);
  await assert.rejects(mcp.connect("alice", "gmail", newTokens, "UTC", previous.generation), /连接已变更/);
  const migrated = await mcp.status("alice");
  assert.equal(migrated.connections[0].analysisEnabled, true);
  assert.equal(migrated.connections[0].reconnectRequired, false);
  assert.deepEqual(migrated.drafts.map(draft => draft.subject), ["existing"]);
  await mcp.sync("alice", "gmail");
  const rateLimited = await db.getMailbox("alice", "gmail");
  assert.deepEqual(rateLimited.queue, ["pending"]);
  assert.equal(rateLimited.nextSyncAt, time + 3600000);
  assert.equal(rateLimited.reconnectRequired, false);
  await mcp.requestSync("alice", "gmail");
  await mcp.sync("alice", "gmail");
  assert.deepEqual(transportCalls, [["pending", "mcp-access"]], "manual sync respects provider backoff");
  throttled = false;
  time += 3600000;
  await mcp.sync("alice", "gmail");
  time += 15000;
  await mcp.sync("alice", "gmail");
  time += 15000;
  await mcp.sync("alice", "gmail");
  assert.deepEqual(analyzed, ["existing", "ignored", "pending", "new"]);
  assert.equal((await db.getMailbox("alice", "gmail")).nextSyncAt, time + 30 * 60000);
  assert.equal((await mcp.status("alice")).drafts.length, 3);
});

test("mailbox status only reads one schedule for visible pending changes in this binding", async () => {
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  const owner = { userId: "a", provider: "gmail", generation: "current" };
  const draft = { ...owner, status: "pending", items: [{ title: "Exam", changeAction: "update" }] };
  const drafts = [{ ...draft, provider: "outlook" }, { ...draft, generation: "old" },
    { ...draft, userId: "other" }, { ...draft, status: "confirmed" }];
  db.getMailbox = async (user, provider) => provider === "gmail" ? { ...owner, active: true } : null;
  db.listMailboxDrafts = async () => ({ drafts, nextBefore: "cursor" });
  const courses = {}, documents = {};
  for (let i = 0; i < 40; i++) {
    const id = "c" + i;
    courses[id] = { id, userId: "a", name: id };
    documents[id] = { id, courseId: id, userId: "a", type: "Schedule",
      text: JSON.stringify({ title: "Exam", startsAt: "2027-01-01" }) };
  }
  let scans = 0;
  db.local.read = async select => { scans++; return select({ courses, documents }); };
  const service = createMailboxService({ db, env });
  const first = await service.status("a");
  assert.equal(scans, 0);
  assert.deepEqual(first.drafts.map(row => row.status), ["confirmed"]);
  assert.equal(first.nextBefore, "cursor");
  for (let i = 0; i < 16; i++) drafts.push({ ...draft, items: [{ ...draft.items[0], course: "c" + i }] });
  const page = await service.status("a");
  assert.equal(scans, 1);
  assert.equal(page.drafts.length, 17);
  for (const [i, row] of page.drafts.slice(1).entries()) {
    assert.equal(row.items[0].candidates.length, 40);
    assert.equal(row.items[0].candidates[0].docId, "c" + i);
  }
  assert.equal(drafts.at(-1).items[0].candidates, undefined);
});

test("a shared schedule ID across courses cannot silently select the wrong target", () => {
  const { candidateLookup, prepare, version } = require("../lib/mailbox-changes");
  const courses = ["one","two"].map(id => ({ id, userId: "a", name: id }));
  const doc = { id: "shared", userId: "a", courseId: "one", type: "Schedule",
    text: JSON.stringify({ title: "Exam", startsAt: "2027-01-01" }) };
  const item = { changeAction: "cancel", targetId: doc.id, targetVersion: version(doc) };
  const docs = [doc, { ...doc, courseId: "two" }];
  assert.deepEqual(candidateLookup(courses, docs, "a")(item), []);
  assert.throws(() => prepare("a", [item], courses, docs), { statusCode: 409 });
  docs[1].userId = "b";
  assert.deepEqual(candidateLookup(courses, docs, "a")(item).map(row => row.version), [version(doc)]);
  assert.equal(prepare("a", [item], courses, docs).deleted[0], doc);
});

for (const dynamo of [false, true]) {
  const mode = dynamo ? "DynamoDB" : "local";
  test(mode + " mailbox binding rejects a mismatched owner or provider before exposing or changing data", async t => {
    const db = await setup(t, dynamo);
    const service = createMailboxService({ db, env });
    const connection = { userId:"alice", provider:"gmail", active:true, generation:"g" };
    const draft = { ...connection, id:"draft", status:"pending", items:[] };
    await db.changeMailbox("alice", "gmail", () => connection, { draft });
    for (const invalid of [{ userId:"bob" }, { provider:"outlook" }]) {
      const row = { ...connection, ...invalid, email:"unrelated@example.test" };
      if (dynamo) await db.dynamo.put("USER#alice", "MAILBOX#gmail", "mailbox", row);
      else await db.local.write(state => { state.mailboxes["alice:gmail"] = row; });
      await assert.rejects(service.status("alice"), { statusCode:409 });
      await assert.rejects(service.disconnect("alice", "gmail"), { statusCode:409 });
      await assert.rejects(service.resolve("alice", "draft", { action:"dismiss", generation:"g" }), { statusCode:409 });
      assert.equal((await db.getMailboxDraft("alice", "draft")).status, "pending");
      const stored = dynamo ? await db.dynamo.get("USER#alice", "MAILBOX#gmail")
        : await db.local.read(state => state.mailboxes["alice:gmail"]);
      assert.deepEqual(stored, row);
    }
  });

  test(mode + " dismiss and retries do not fetch the schedule, duplicate writes or skip the binding guard", async t => {
    const db = await setup(t, dynamo);
    const service = createMailboxService({ db, env });
    const connection = { userId:"alice", provider:"gmail", active:true, generation:"g" };
    const draft = { ...connection, id:"draft", status:"pending", items:[] };
    await db.changeMailbox("alice", "gmail", () => connection, { draft });
    const writes = dynamo ? t.mock.method(db.dynamo, "transactPut") : t.mock.method(db.local, "save");
    const docs = t.mock.method(db, "listScheduleDocuments");
    const courses = t.mock.method(db, "listCourses");
    const lookups = t.mock.method(db, "getMailboxDraft");
    const dismiss = () => service.resolve("alice", "draft", { action:"dismiss", generation:"g" });
    await assert.rejects(service.resolve("alice", "draft", { action:"dismiss", generation:"old" }), { statusCode:409 });
    assert.equal((await dismiss()).draft.status, "dismissed");
    assert.equal((await dismiss()).draft.status, "dismissed");
    assert.equal((await db.resolveMailboxDraft("alice", "draft", [], "confirm", "g")).done, true);
    assert.equal(writes.mock.callCount(), 1);
    assert.equal(lookups.mock.callCount(), dynamo ? 4 : 0);
    assert.equal(docs.mock.callCount(), 0);
    assert.equal(courses.mock.callCount(), 0);
  });
}

for (const dynamo of [false, true]) {
  const mode = dynamo ? "DynamoDB" : "local";

  test(mode + " rejects a mismatched draft or analysis without advancing the mailbox", async t => {
    const db = await setup(t, dynamo);
    const connection = { userId:"alice", provider:"gmail", active:true, generation:"g" };
    await db.changeMailbox("alice", "gmail", () => connection);
    for (const field of ["analysis", "draft"]) {
      const row = { ...connection, id:"x", userId:"bob" };
      await assert.rejects(db.changeMailbox("alice", "gmail", before => ({ ...before, queue:[] }), { [field]:row }), { statusCode:409 });
      assert.deepEqual(await db.getMailbox("alice", "gmail"), connection);
    }
  });

  test(mode + " purge keeps misplaced rows and other generations, and retries perform no empty writes", async t => {
    const db = await setup(t, dynamo);
    const connection = { userId:"alice", provider:"gmail", active:true, generation:"g" };
    const stale = { ...connection, id:"first" };
    const current = { ...connection, id:"second", generation:"g2" };
    await db.changeMailbox("alice", "gmail", () => connection, { draft:stale, analysis:stale });
    await db.changeMailbox("alice", "gmail", () => current, { draft:current, analysis:current });
    const misplaced = { ...connection, id:"other", userId:"bob" };
    if (dynamo) await db.dynamo.put("MAILBOX#alice", "DRAFT#other", "mailboxDraft", misplaced);
    else await db.local.write(state => { state.mailboxDrafts["alice:other"] = misplaced; });
    const writes = dynamo ? t.mock.method(db.dynamo, "transactPut") : t.mock.method(db.local, "save");
    const purge = () => db.purgeMailboxDrafts("alice", "gmail", "g");
    await purge();
    await purge();
    assert.equal(writes.mock.callCount(), dynamo ? 2 : 1);
    assert.equal(await db.getMailboxDraft("alice", "first"), null);
    assert.equal(await db.getMailboxAnalysis("alice", "first"), null);
    assert.deepEqual(await db.getMailboxDraft("alice", "second"), current);
    assert.deepEqual(await db.getMailboxAnalysis("alice", "second"), current);
    const row = dynamo ? await db.dynamo.get("MAILBOX#alice", "DRAFT#other")
      : await db.local.read(state => state.mailboxDrafts["alice:other"]);
    assert.deepEqual(row, misplaced);
    assert.deepEqual((await db.listMailboxDrafts("alice")).drafts, [current]);
    if (!dynamo) assert.deepEqual((await db.listMailboxDrafts("bob")).drafts, []);
  });
}

test("DynamoDB purge rechecks the generation if a page changed before deletion", async t => {
  const db = await setup(t, true);
  const draft = { id:"example", userId:"alice", provider:"gmail", generation:"old" };
  const fresh = { ...draft, generation:"new" };
  const put = data => db.dynamo.put("MAILBOX#alice", "DRAFT#example", "mailboxDraft", data);
  await put(draft);
  const transact = db.dynamo.transactPut.bind(db.dynamo);
  const attempt = t.mock.method(db.dynamo, "transactPut", async records => {
    await put(fresh);
    return transact(records);
  }, { times:1 });
  await db.purgeMailboxDrafts("alice", "gmail", "old");
  assert.equal(attempt.mock.callCount(), 1);
  assert.deepEqual(await db.getMailboxDraft("alice", "example"), fresh);
});

test("DynamoDB draft pagination still reaches owned rows after a misplaced page boundary", async t => {
  const db = await setup(t, true);
  for (let id = 10; id < 32; id++) {
    const draft = { id:String(id), userId:id === 12 ? "bob" : "alice", provider:"gmail", generation:"g" };
    await db.dynamo.put("MAILBOX#alice", "DRAFT#" + id, "mailboxDraft", draft);
  }
  const page = await db.listMailboxDrafts("alice");
  assert.equal(page.drafts.length, 19);
  assert.equal(page.nextBefore, "12");
  const next = await db.listMailboxDrafts("alice", page.nextBefore);
  assert.deepEqual(next.drafts.map(row => row.id), ["11", "10"]);
  assert.equal(next.nextBefore, null);
});

test("DynamoDB purge bounds conflicts, reports write failures, and can resume cleanup", async t => {
  const db = await setup(t, true);
  const draft = { id:"example", userId:"alice", provider:"gmail", generation:"old" };
  await db.dynamo.put("MAILBOX#alice", "DRAFT#example", "mailboxDraft", draft);
  const purge = () => db.purgeMailboxDrafts("alice", "gmail", "old");
  const writes = t.mock.method(db.dynamo, "transactPut", async () => {
    throw Object.assign(new Error("busy"), { code:"TransactionCanceledException" });
  });
  await assert.rejects(purge(), { statusCode:409 });
  assert.equal(writes.mock.callCount(), 6);
  writes.mock.mockImplementation(async () => { throw new Error("write failed"); });
  await assert.rejects(purge(), /write failed/);
  assert.equal(writes.mock.callCount(), 7);
  assert.deepEqual(await db.getMailboxDraft("alice", "example"), draft);
  writes.mock.restore();
  await purge();
  assert.equal(await db.getMailboxDraft("alice", "example"), null);
});

for (const writeMode of ["grouped", "serial"]) {
  test("mailbox " + writeMode + ": simultaneous decisions survive restart and never acknowledge a failed group", async t => {
    const db = await setup(t, false);
    const { LocalStore } = require("../lib/local-store");
    const file = db.local.file;
    db.local = new LocalStore(file, { writeMode });
    const binding = { userId: "alice", provider: "gmail", active: true, generation: "g" };
    const ids = Array.from({ length: 8 }, (_, i) => "review-" + i);
    for (const id of ids) {
      const draft = { ...binding, id, status: "pending", items: [] };
      await db.changeMailbox("alice", "gmail", () => binding, { draft });
    }
    const save = t.mock.method(db.local, "save");
    const dismiss = id => db.resolveMailboxDraft("alice", id, [], "dismiss", "g");
    save.mock.mockImplementationOnce(async () => { throw Error("disk full"); });
    const failed = await Promise.allSettled(ids.map(dismiss));
    const count = writeMode === "grouped" ? 8 : 1;
    assert.equal(failed.filter(row => row.status === "rejected" && /disk full/.test(row.reason)).length, count);
    const inspect = () => new LocalStore(file, { writeMode }).read(s => ids.map(id => s.mailboxDrafts["alice:" + id].status));
    assert.deepEqual(await inspect(), ids.map((_, i) => i < count ? "pending" : "dismissed"));
    const results = await Promise.all(ids.map(dismiss));
    assert.equal(results.filter(row => !row.done).length, count);
    assert.equal(save.mock.callCount(), writeMode === "grouped" ? 2 : 9);
    assert.deepEqual(await inspect(), ids.map(() => "dismissed"));
    await db.changeMailbox("alice", "gmail", before => ({ ...before, generation: "other" }));
    await assert.rejects(dismiss(ids[0]), error => error.statusCode === 409);
  });
}
