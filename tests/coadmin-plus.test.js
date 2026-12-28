const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudyBridgeDatabase } = require("../lib/database");
const { memoryDynamo } = require("./helpers/community-dynamo");
const { quota, grant, history } = require("../lib/coadmin-plus");

for (const mode of ["local", "dynamodb"]) test(mode + ": shared monthly Plus grants", async t => {
  const db = new StudyBridgeDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-grants-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  db.local.file = path.join(dir, "db.json");
  if (mode === "dynamodb") {
    const cloud = memoryDynamo();
    db.dynamo = cloud.store;
    db.dynamo.scanType = async type => [...cloud.rows.values()].filter(r => r.type.S === type).map(r => JSON.parse(r.data.S));
  }
  const before = new Date("2026-12-31T15:59:59Z"), after = new Date("2026-12-31T16:00:00Z");
  for (const [id, role] of [["a","co-admin"], ["b","co-admin"], ["owner","student"], ["target","student"], ["other","student"], ["paid","student"], ["higher","student"]]) {
    await db.createUser({ id, role, email: id+"@example.test", profile: { sbId: id } });
  }
  const issue = (actorId, requestId, date = before) => grant(db, { creators: ["owner@example.test"], actorId, requestId,
    invite: { id: requestId, code: requestId, label: "study group" } }, date);
  const upgrade = (actorId, targetId, requestId, date = before) => grant(db, { creators: ["owner@example.test"], actorId, requestId, targetId }, date);
  const legacy = { id: "legacy", code: "legacy", createdAt: before.toISOString(), role: "student", createdBy: "a" };
  if (db.dynamo) await db.dynamo.put("INVITE#legacy", "META", "invite", legacy);
  else await db.local.write(s => { s.invites.legacy = legacy; });
  const balance = async (id, date = before) => (await quota(db, id, await db.listInvites(), date)).remaining;
  assert.equal(await balance("a"), 2);
  await db.updateUser("higher", { membershipTier: "pro" });
  for (const id of ["a", "b", "owner", "higher"]) await assert.rejects(upgrade("a", id, "guard"), {statusCode:400});
  await assert.rejects(issue("other", "blocked"), {statusCode:403});
  await db.setUserAccess("target", "pro", "creator", "standard", []);
  await assert.rejects(upgrade("a","target","protect-pro"), {statusCode:400});
  assert.equal((await db.getUser("target")).membershipTier, "pro");
  await db.setUserAccess("target", "standard", "creator", "pro", []);
  const billing = { mode: "alipay-live", entitlementExpiresAt: after.getTime() };
  if (db.dynamo) await db.dynamo.put("USER#paid", "BILLING#alipay-live", "billing", billing);
  else await db.local.write(s => { s.alipayLive = { paid: billing }; });
  assert.equal((await upgrade("a","paid","already-paid")).changed, false);
  assert.equal(await balance("a"), 2);
  const concurrent = await Promise.all([upgrade("a","target","one"), upgrade("a","target","two")]);
  assert.equal(concurrent.filter(x => x.changed).length, 1);
  assert.equal((await db.getUser("target")).membershipTier, "plus");
  assert.equal((await db.getUser("target")).role, "student");
  assert.equal(await balance("a"), 1);
  assert.deepEqual(await history(db,"a"), [{ at:before.toISOString(), recipient:null }]);
  assert.deepEqual(await history(db,"b"), []);
  assert.equal((await upgrade("b","target","already")).changed, false);
  assert.equal(await balance("b"), 3);
  const results = await Promise.allSettled([issue("a","last"), upgrade("a","other","also-last")]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.find(x => x.status === "rejected").reason.statusCode, 409);
  assert.equal(await balance("a"), 0);
  await db.deleteInvite("legacy");
  assert.equal(await balance("a"), 0);
  const replay = await Promise.all([issue("b","retry"), issue("b","retry")]);
  assert.equal(replay[0].invite.id, replay[1].invite.id);
  assert.equal(await balance("b"), 2);
  await assert.rejects(upgrade("b","target","retry"), {statusCode:409});
  assert.equal(await balance("a", after), 3);
  assert.equal((await issue("a","next-month",after)).quota.remaining, 2);
  for (let i = 0; i < 21; i++) {
    const id = "student" + i;
    await db.createUser({ id, role:"student", email:id+"@example.test" });
    const result = await grant(db, { creators:["owner@example.test"], actorId:"owner", requestId:"admin-"+i,
      targetId:id, gift:{role:"admin",identifier:id+"@example.test"} }, new Date(after.getTime()+i));
    assert.equal(result.quota, null);
  }
  const recent = await history(db,"owner");
  assert.equal(recent.length,20);
  assert.deepEqual(recent[0],{ at:"2026-12-31T16:00:00.020Z", recipient:"st***@example.test" });
  assert.equal(recent.at(-1).at,"2026-12-31T16:00:00.001Z");
});

test("delegated UI shows the shared quota, locks exhausted gifts, and routes hosted beta to the main site", () => {
  const ui = require("../public/i18n");
  const source = require("node:fs").readFileSync(require.resolve("../public/app"), "utf8");
  const markup = source.slice(source.indexOf("  function giftsHtml("), source.indexOf("  function releaseQueueHtml("));
  const render = require("node:vm").runInNewContext(markup + "\ngiftsHtml", { ui, esc: String });
  const overview = { csrfToken: "test", history: [], quota: { remaining: 0, limit: 3, month: "2026-12" } };
  for (const [language, expected] of [["zh-CN", "本月剩余 0 / 3"], ["en", "0 of 3 monthly Plus grants remaining"]]) {
    ui.setLanguage(language);
    const html = render(overview);
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html, /inviteRole|邀请码|Invitation code/);
    assert.match(html, /data-action="gift-plus" disabled/);
    const beta = render({ mainGrantUrl: "https:\/\/main.example.test/app?page=admin&section=gifts" });
    assert.match(beta, /href="https:\/\/main.example.test/);
    assert.doesNotMatch(beta, /data-action="gift-plus"/);
    assert.doesNotMatch(render({ csrfToken:"test", quota:null }), /data-action="gift-plus" disabled/);
  }
  ui.setLanguage("zh-CN");
});
