const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const wx = require("../lib/wechat-login");
const { wechatRoutes } = require("../lib/wechat-routes");
const { StudyBridgeDatabase } = require("../lib/database");
const { createEmailVerification } = require("../lib/email-verification");
const { hashPassword, verifyPassword, hashToken } = require("../lib/security");
const { memoryDynamo } = require("./helpers/community-dynamo");

const config = { STUDYBRIDGE_WECHAT_LOGIN: "public", STUDYBRIDGE_PRIVATE_BETA: "false", APP_BASE_URL: "https://example.test", WECHAT_OA_APP_ID: "oa", WECHAT_OA_APP_SECRET: "oa-test-secret",
  WECHAT_WEB_APP_ID: "web", WECHAT_WEB_APP_SECRET: "web-test-secret", WECHAT_UNION_NAMESPACE: "fixture" };
const phone = { headers: { "user-agent": "MicroMessenger" } }, pc = { headers: {} };

test("both WeChat web flows use the same identity and only disclose a nonce and fixed callback to WeChat", async () => {
  const inside = wx.configuration(phone, config), outside = wx.configuration(pc, config);
  const request = async url => Response.json(url.pathname === "/sns/userinfo" ? { openid: "oa-open", unionid: "common" } :
    { access_token: "temp", ...(url.searchParams.get("appid") === "oa" ? { openid: "oa-open" } : { openid: "web-open", unionid: "common" }) });
  assert.equal(await wx.identity(inside, "phone-code", request), await wx.identity(outside, "web-code", request));
  for (const provider of [inside, outside]) {
    const flow = wx.start(provider, { mode: "bind", session: "private-session", fragment: "private-share" }, 100);
    const url = new URL(flow.location), state = url.searchParams.get("state");
    assert.equal(url.pathname, provider.inside ? "/connect/oauth2/authorize" : "/connect/qrconnect");
    assert.equal(url.searchParams.get("redirect_uri"), "https://example.test/api/auth/wechat/callback");
    assert.doesNotMatch(url.href, /private|secret/);
    assert.equal(wx.verify(provider, state, flow.cookie, 200).mode, "bind");
    assert.throws(() => wx.verify(provider, state, "", 200));
    assert.throws(() => wx.verify(provider, "wrong-state", flow.cookie, 200));
    assert.throws(() => wx.verify(provider, state, flow.cookie, 600101));
  }
  const oaOnly = wx.configuration(phone, { ...config, WECHAT_UNION_NAMESPACE: "" });
  assert.equal(new URL(wx.start(oaOnly, {}).location).searchParams.get("scope"), "snsapi_base");
  assert.ok(await wx.identity(oaOnly, "code", request));
  await assert.rejects(wx.identity(inside, "code", async () => Response.json({ openid: "oa-open", access_token: "x" })), /标识/);
  assert.equal(wx.configuration(pc, { ...config, WECHAT_UNION_NAMESPACE: "" }), null);
});

for (const mode of ["local", "dynamodb"]) test(mode + " unique sign-in identities survive concurrent registrations and bindings", async t => {
  const db = new StudyBridgeDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-wechat-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  db.local.file = path.join(dir, "db.json");
  if (mode === "dynamodb") {
    const { store, rows } = memoryDynamo();
    store.scanType = async type => [...rows.values()].filter(row => row.type.S === type).map(row => JSON.parse(row.data.S));
    db.dynamo = store;
  }
  await db.createUser({ id: "before", email: "before@example.test", profile: { sbId: "beforeId" } });
  const race = await Promise.allSettled(["a", "b"].map(id => db.createUser({ id, email: "", wechatKey: "same" })));
  assert.equal(race.filter(x => x.status === "fulfilled").length, 1);
  const winner = await db.findUserByWechat("same");
  await db.createUser({ id: "other", email: "", wechatKey: "other" });
  assert.equal(await db.findUserByEmail(""), null);
  const claims = await Promise.allSettled([winner.id, "other"].map(id => db.bindLoginIdentity(id, "email", "same@example.test", "hash")));
  assert.equal(claims.filter(x => x.status === "fulfilled").length, 1);
  const claimant = await db.findUserByEmail("same@example.test");
  assert.equal(claimant.passwordHash, "hash");
  assert.equal((await db.findUserBySbId(claimant.profile.sbId, { forLogin: true })).id, claimant.id);
  assert.equal((await db.findUserByEmail("before@example.test")).profile.sbId, "beforeId");
  assert.equal((await db.findUserByWechat(claimant.wechatKey)).id, claimant.id);
  if (mode === "dynamodb") {
    assert.equal((await db.dynamo.get("SBID#" + claimant.profile.sbId, "USER")).userId, claimant.id);
    assert.equal(await db.dynamo.get("EMAIL#", "USER"), null);
  } else {
    const reopened = new StudyBridgeDatabase();
    reopened.local.file = db.local.file;
    assert.equal((await reopened.findUserByWechat(claimant.wechatKey)).id, claimant.id);
    assert.ok(!Object.hasOwn((await reopened.local.load()).emailIndex, ""));
  }
  await assert.rejects(db.bindLoginIdentity(claimant.id, "wechatKey", "replacement"), { statusCode: 409 });
});

test("login from a shared document, optional email enrolment, and existing-account linking", async t => {
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  const db = new StudyBridgeDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sb-wechat-routes-"));
  db.local.file = path.join(dir, "db.json");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.origin, "https://api.weixin.qq.com");
    const id = url.searchParams.get("code");
    return Response.json({ access_token: "temp", openid: id, unionid: id });
  });
  let delivered;
  const mail = createEmailVerification({ db, sendEmail: async message => { delivered = message; } });
  const route = wechatRoutes({ db, currentUser: async req => req.auth, accountSecurity: auth => ({ csrfToken: auth.tokenHash, recentWechat: true }),
    readJson: async req => req.body, sendJson: (_res, status, data, headers) => ({ status, data, headers }),
    sendError: (_res, status, error) => ({ status, error }), sendRedirect: (_res, location, headers) => ({ location, headers }),
    issueEmailCode: mail.issue, verifyEmailCode: mail.verify, hashPassword, validateInvite: async () => ({}), signupRole: async () => "student" });
  function call(path, body, auth, cookie = "", csrf = auth?.tokenHash) {
    return route({ method: body ? "POST" : "GET", headers: { ...phone.headers, cookie, "content-type": "application/json", "x-csrf-token": csrf }, body, auth },
      { setHeader() {} }, new URL(path, config.APP_BASE_URL));
  }
  const start = (body, auth) => call("/api/auth/wechat/start", body, auth);
  const end = (flow, code, auth) => call("/api/auth/wechat/callback?" + new URLSearchParams({ code, state: new URL(flow.data.location).searchParams.get("state") }),
    null, auth, flow.headers["set-cookie"].split(";")[0]);
  const share = { id: "office_1", ownerId: "owner", kind: "docs", token: "ab".repeat(32) };
  assert.equal((await call("/api/auth/wechat/callback", {})).status, 405);
  assert.equal((await call("/api/auth/wechat/start", null)).status, 405);
  const flow = await start({ target: { page: "tools" }, share });
  assert.ok(!flow.data.location.includes(share.token));
  const first = await end(flow, "student");
  assert.equal(first.location, "/app?page=tools#office=office_1&owner=owner&kind=docs&token=" + share.token);
  const token = first.headers["set-cookie"][1].split(";")[0].split("=")[1];
  const session = await db.getSession(hashToken(token));
  const auth = { user: await db.getUser(session.userId), tokenHash: hashToken(token) };
  assert.equal(auth.user.email, "");
  const email = "student@example.test", inputs = { userId: auth.user.id, email };
  assert.equal((await call("/api/me/wechat/email-code", inputs, auth)).status, 200);
  assert.equal(delivered.to, email);
  const code = delivered.text.match(/\d{6}/)[0];
  assert.equal((await call("/api/me/wechat/email", { ...inputs, code: code === "000000" ? "000001" : "000000", password: "new-password" }, auth)).status, 400);
  assert.equal((await call("/api/me/wechat/email", { ...inputs, code, password: "new-password" }, auth)).status, 200);
  const linked = await db.findUserByEmail(email);
  assert.equal(linked.id, auth.user.id);
  assert.ok(await verifyPassword("new-password", linked.passwordHash));
  await end(await start({}), "student");
  assert.equal((await db.listUsers()).length, 1);
  const existing = { user: await db.createUser({ id: "old", email: "old@example.test", name: "Existing", profile: { school: "UT" } }), tokenHash: "old-session" };
  const bind = { mode: "bind", userId: existing.user.id };
  assert.equal((await call("/api/auth/wechat/start", bind, existing, "", "wrong")).status, 403);
  assert.match((await end(await start(bind, existing), "unclaimed", auth)).location, /wechatSettings=error/);
  assert.match((await end(await start(bind, existing), "student", existing)).location, /wechatSettings=error/);
  assert.equal((await end(await start(bind, existing), "unclaimed", existing)).location, "/app?wechatSettings=bound");
  const oldSignIn = await end(await start({}), "unclaimed");
  const oldToken = oldSignIn.headers["set-cookie"][1].split(";")[0].split("=")[1];
  assert.equal((await db.getSession(hashToken(oldToken))).userId, "old");
  assert.equal((await db.getUser("old")).profile.school, "UT");
  assert.equal((await db.listUsers()).length, 2);
});

test("hosted beta WeChat sign-in requires a linked, eligible account before issuing access", async t => {
  const { createBetaGate } = require("../lib/private-beta");
  for (const [key, value] of Object.entries({ ...config, STUDYBRIDGE_PRIVATE_BETA: "true", STUDYBRIDGE_WECHAT_LOGIN: "beta", WECHAT_UNION_NAMESPACE: "" })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  t.mock.method(globalThis, "fetch", async () => Response.json({ openid: "test-openid", access_token: "test-access" }));
  let eligible = false;
  const gate = createBetaGate({ openMainSession: async () => null, lookupAccess: async () => ({ grant: null }),
    openWechatSession: async key => {
      assert.match(key, /^[a-f0-9]{64}$/);
      return eligible && { email: "test@example.test", grant: "test-grant", session: "test-session=1" };
    } });
  async function get(url, cookie = "", ua = "MicroMessenger") {
    const res = { headers: {}, setHeader(k,v) { this.headers[k] = v; }, writeHead(status, headers) {
      this.status = status; Object.assign(this.headers, headers);
    }, end(body) { this.body = body; } };
    await gate({ method: "GET", url, headers: { host: "example.test", cookie, "user-agent": ua } }, res);
    return res;
  }
  assert.match((await get("/beta/wechat")).body, /首次使用/);
  assert.equal((await get("/api/me/security")).status, 403);
  const start = await get("/beta/wechat/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const cookie = start.headers["set-cookie"].split(";")[0];
  const callback = "/api/auth/wechat/callback?code=sample&state=" + state;
  assert.equal((await get(callback)).status, 403);
  const denied = await get(callback, cookie);
  assert.match(denied.body, /确认内测资格/);
  assert.equal(typeof denied.headers["set-cookie"], "string");
  eligible = true;
  const allowed = await get(callback, cookie);
  assert.equal(allowed.headers.location, "/app");
  assert.ok(allowed.headers["set-cookie"].includes("test-session=1"));
});

test("credentials alone cannot enable WeChat and beta approval never carries over to public", () => {
  for (const env of [{}, { STUDYBRIDGE_WECHAT_LOGIN: "true" }, { STUDYBRIDGE_WECHAT_LOGIN: "beta" },
    { STUDYBRIDGE_WECHAT_LOGIN: "public", STUDYBRIDGE_PRIVATE_BETA: "true" }]) {
    for (const browser of [phone, pc]) {
      assert.equal(wx.configuration(browser, { ...config, STUDYBRIDGE_WECHAT_LOGIN: "", ...env }), null);
    }
  }
  assert.ok(wx.configuration(phone, { ...config, STUDYBRIDGE_PRIVATE_BETA: "true", STUDYBRIDGE_WECHAT_LOGIN: "beta" }));
  assert.deepEqual(require("../lib/wechat-routes").returnPath({ page: "admin", section: "users", other: "ignored" }),
    "/app?page=admin&section=users");
});

test("lightweight entry keeps ordinary sign-in and adds WeChat only after explicit opt-in", async () => {
  const script = await fs.readFile(path.resolve(__dirname, "../public/login-entry.js"), "utf8");
  for (const enabled of [false, true]) {
    const calls = [], assigned = [], added = [], submit = { disabled: true }, stub = { addEventListener() {} };
    const google = { disabled: true, after(...items) { added.push(...items); } };
    const form = { ...stub, querySelector(selector) { return selector.includes("submit") ? submit : selector.includes("google-login") ? google : stub; } };
    const fixture = {
      document: { querySelector: () => form, getElementById: () => ({}), createElement: () => ({ dataset: {} }) },
      window: { ...stub, StudyBridgeI18n: { bindStatic() {}, text: value => value } },
      location: { href: "https://example.test/login", assign: url => assigned.push(url) },
      URL, URLSearchParams, AbortSignal, fetch: async (path, opts) => {
        calls.push([path, opts]);
        if (path === "/api/auth/google/config") return Response.json({ enabled: true, wechatEnabled: enabled });
        return Response.json({ location: "https://example.test/provider" });
      }
    };
    require("node:vm").runInNewContext(script, fixture);
    await new Promise(setImmediate);
    assert.equal(google.disabled, false);
    assert.equal(submit.disabled, false);
    assert.equal(calls.length, 1);
    assert.equal(added.length, enabled ? 2 : 0);
    if (enabled) {
      await added[0].onclick();
      assert.equal(calls[1][0], "/api/auth/wechat/start");
      assert.equal(calls[1][1].method, "POST");
      assert.deepEqual(assigned, ["https://example.test/provider"]);
    }
  }
});
