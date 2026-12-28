"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { StudyBridgeDatabase } = require("../lib/database");
const { LocalStore } = require("../lib/local-store");
const { effectiveRole } = require("../lib/account-roles");
const { createAdminAccountsApi } = require("../lib/admin-accounts-api");
const { hashToken } = require("../lib/security");
const grants = require("../lib/coadmin-plus");

// Exercise the real authorization, membership and invite handlers without booting
// the HTTP server. Sessions, transport and the calendar are synthetic.
const source = ["../lib/http/session", "../lib/services/account", "../server.js"]
  .map(name => require("node:fs").readFileSync(require.resolve(name), "utf8")).join("\n");
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, "expected account handler in server.js");
  return source.slice(from, to);
}
const handlers = new vm.Script([
  section("function withEffectiveRole(", "function canUseAdvancedStudyThinking("),
  section("async function requireAdminSession(", "async function requireAdmin("),
  section("function feedbackJson(", "\n  return {\n"),
  section("async function handleRequest(", "staticAssets.prepare()"),
  "const route = createAdminAccountsApi({db, requireAdminSession, withEffectiveRole, adminEmails, hostedBeta,",
  "  readJson, sendJson, sendError, feedbackJson, coAdminPlus, teamWorkspace});",
  "(req, res) => handleRequest(res, () => route(req, res, req, req.method))"
].join("\n"));
const gifts = "/api/admin/membership-gifts";
const invites = "/api/admin/invites", plus = "/api/admin/plus-grants";
const membership = "/api/admin/users/second/membership";
const month = "2026-12";

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-role-quota-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "synthetic.json");
  // Bypass environment-based driver selection, including incidental cloud settings.
  const db = Object.assign(Object.create(StudyBridgeDatabase.prototype), {
    mode: "local", local: new LocalStore(file), dynamo: null
  });
  const creators = ["creator@example.test"];
  for (const id of ["creator", "helper", "first", "second"]) {
    await db.createUser({ id, email: id + "@example.test", profile: { sbId: id },
      role: id === "helper" ? "co-admin" : "student", membershipTier: "standard" });
  }
  const now = new Date("2026-12-31T15:59:59Z");
  const route = handlers.runInNewContext({
    db, createAdminAccountsApi, effectiveRole, hostedBeta: false, adminEmails: () => creators,
    teamWorkspace: { allowed: (actor, key) => db.local.read(s =>
      s.teamWorkspace?.policies?.[actor.id]?.rights.includes(key) ?? true) },
    coAdminPlus: {
      history: grants.history,
      grant: (store, command) => grants.grant(store, command, now),
      quota: (store, id, rows) => grants.quota(store, id, rows, now)
    },
    trace: require("../lib/request-trace"),
    usage: { failureKind() {} },
    currentUser: async req => {
      const user = await db.getUser(req.session);
      return { user: { ...user, role: effectiveRole(user, creators) }, tokenHash: req.session };
    },
    readJson: async req => req.body,
    sendJson: (res, status, data) => Object.assign(res, { status, ...data }),
    sendError: (res, status, error) => Object.assign(res, { status, error })
  });
  async function request(session, pathname, body) {
    const method = !body ? "GET" : pathname === membership ? "PATCH" : "POST";
    const prefix = method === "PATCH" ? "admin-membership:" : pathname === gifts ? "membership-gifts:" : "admin-invites:";
    const headers = { "content-type": "application/json", "x-csrf-token": hashToken(prefix + session) };
    const res = {};
    await route({ method, pathname, headers, session, body: { actorId: session, ...body } }, res);
    assert.ok(res.status, "route must send a response");
    return res;
  }
  const helper = (pathname, body) => request("helper", pathname, body);
  return { db, request, helper, now, restart() { db.local = new LocalStore(file); } };
}

test("two invitations and one direct Plus grant share three slots, including retries after restart", async t => {
  const { db, helper, restart, now } = await fixture(t);
  const overview = () => helper(invites);
  assert.deepEqual((await overview()).quota, { month, limit: 3, remaining: 3 });
  const invite = { month, requestId: "one", label: "study group" };
  const [a, retry] = await Promise.all([helper(invites, invite), helper(invites, invite)]);
  assert.equal(a.status, 201);
  assert.equal(retry.invite.id, a.invite.id);
  assert.equal(a.invite.role, "student");
  assert.equal(a.invite.maxUses, 1);
  assert.equal(retry.quota.remaining, 2);
  const upgrade = { month, requestId: "two", email: "first@example.test" };
  const upgraded = await helper(plus, upgrade);
  assert.equal(upgraded.status, 200);
  assert.equal(upgraded.changed, true);
  assert.equal(upgraded.quota.remaining, 1);
  assert.equal((await db.getUser("first")).membershipTier, "plus");
  assert.equal((await db.getUser("first")).role, "student");
  const last = await helper(invites, { month, requestId: "three" });
  assert.equal(last.status, 201);
  assert.equal(last.quota.remaining, 0);
  restart();
  const before = await fs.readFile(db.local.file);
  assert.equal((await helper(plus, upgrade)).status, 200);
  assert.equal((await helper(invites, invite)).invite.id, a.invite.id);
  assert.equal((await helper(plus, { ...upgrade, requestId: "one" })).status, 409);
  assert.equal((await helper(plus, { month, requestId: "four", email: "second@example.test" })).status, 409);
  assert.equal((await helper(invites, { month, requestId: "five" })).status, 409);
  assert.deepEqual(await fs.readFile(db.local.file), before);
  assert.equal((await db.getUser("second")).membershipTier, "standard");
  assert.equal((await db.listInvites()).length, 2);
  assert.equal((await overview()).quota.remaining, 0);
  now.setTime(Date.parse("2026-12-31T16:00:00Z"));
  assert.deepEqual((await overview()).quota, { month: "2027-01", limit: 3, remaining: 3 });
  assert.equal((await helper(invites, invite)).status, 409);
  assert.equal((await helper(invites, { month: "2027-01", requestId: "next" })).quota.remaining, 2);
});

test("delegation cannot confer elevated roles or edit creator access; developer uses separate controls", async t => {
  const { db, request, helper } = await fixture(t);
  const change = { accessLevel: "co-admin", expectedLevel: "standard" };
  const before = await fs.readFile(db.local.file);
  assert.equal((await request("first", invites, { role: "student" })).status, 403);
  assert.equal((await helper(membership, change)).status, 403);
  for (const role of ["admin", "co-admin", "pro"]) {
    assert.equal((await helper(invites, { month, requestId: role, role })).status, 403);
  }
  for (const id of ["creator", "helper"]) {
    assert.equal((await helper(plus, { month, email: id + "@example.test", requestId: id })).status, 400);
  }
  assert.deepEqual(await fs.readFile(db.local.file), before);
  assert.equal((await helper(invites)).quota.remaining, 3);
  const creator = (pathname, body) => request("creator", pathname, body);
  const result = await creator(membership, change);
  assert.equal(result.status, 200);
  assert.equal(result.user.role, "co-admin");
  assert.equal((await db.getUser("second")).role, "co-admin");
  for (let n = 0; n < 4; n++) {
    const issued = await creator(invites, { role: "co-admin" });
    assert.equal(issued.status, 201);
    assert.equal(issued.invite.role, "co-admin");
  }
  assert.equal((await creator(invites)).invites.length, 4);
  assert.equal((await creator(invites)).quota, undefined);
  const delegated = await helper(invites);
  assert.equal(delegated.invites.length, 0);
  assert.equal(delegated.quota.remaining, 3);
});

test("gifts share legacy slots and expose only the issuer's direct history after restart", async t => {
  const { db, helper, request, restart } = await fixture(t);
  const command = { month, requestId:"send", identifier:"@first" };
  assert.equal((await helper(invites, { month, requestId:"code" })).quota.remaining, 2);
  const results = await Promise.all([helper(gifts, command), helper(gifts, command)]);
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.equal(result.quota.remaining, 1);
    assert.deepEqual(result.history, [{ recipient:"SB ID · first", at:"2026-12-31T15:59:59.000Z" }]);
  }
  restart();
  const again = await helper(gifts, { month, requestId:"again", identifier:"FIRST@example.test" });
  assert.equal(again.changed, false);
  assert.equal(again.quota.remaining, 1);
  assert.equal((await helper(gifts)).history.length, 1);
  assert.equal((await request("creator", gifts)).history.length, 0);
  const admin = await request("creator", gifts, { requestId:"owner", identifier:"SECOND@example.test" });
  assert.equal(admin.status, 200);
  assert.equal(admin.quota, null);
  assert.equal(admin.history[0].recipient, "se***@example.test");
  assert.equal((await db.getUser("second")).membershipTier, "plus");
  assert.equal((await helper(gifts)).history.length, 1);
  assert.equal((await helper(invites)).quota.remaining, 1);
});

test("gift requests protect roles, account identity and revoked rights", async t => {
  const { db, helper, request, now } = await fixture(t);
  const send = { month, requestId:"one", identifier:"first" };
  assert.equal((await request("first", gifts)).status, 403);
  assert.equal((await request("first", gifts, send)).status, 403);
  await db.local.write(s => { s.users.second.membershipTier = "pro"; });
  for (const identifier of ["creator","helper","second","missing","bad id"]) {
    assert.equal((await helper(gifts, { ...send, identifier })).status, 400);
  }
  assert.equal((await helper(gifts, { ...send, role:"admin" })).status, 400);
  await assert.rejects(grants.grant(db, { actorId:"helper", creators:["creator@example.test"], targetId:"first",
    requestId:"test", gift:{ identifier:"different", role:"co-admin" } }, now), /账号信息已变更/);
  assert.equal((await helper(gifts)).quota.remaining, 3);
  await db.local.write(s => { s.teamWorkspace = { policies:{ helper:{ rights:[], limit:3 } } }; });
  assert.equal((await helper(gifts)).status, 403);
  assert.equal((await helper(gifts, send)).status, 403);
  assert.equal((await db.getUser("first")).membershipTier, "standard");
});
