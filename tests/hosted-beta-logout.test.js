"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createAuthApi, createEndSession } = require("../lib/auth-api");
const { createBetaGate } = require("../lib/private-beta");
const { clearSessionCookie, SESSION_COOKIE, hashToken } = require("../lib/security");

const origin = "https://beta.example.test";
function fixture(t, hosted, endSession) {
  const previous = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = previous;
  });
  const gate = createBetaGate({
    endSession,
    openMainSession: hosted ? async () => ({ email: "helper@example.test", grant: "co-admin", session: "fixture=1" }) : null,
    lookupAccess: async () => ({ grant: "co-admin" }),
    verifyEmailCode: async () => {}
  });
  return async (method, url, cookie = "", from = origin) => {
    const req = { method, url, headers: { host: "beta.example.test", origin: from, cookie, accept: "text/html",
      "content-type": "application/x-www-form-urlencoded" },
      async *[Symbol.asyncIterator]() { yield Buffer.from("email=helper%40example.test&code=123456"); } };
    const res = {
      headers: {}, setHeader(k,v) { this.headers[k]=v; },
      writeHead(status, headers) { this.status=status; Object.assign(this.headers, headers); },
      end(body) { this.body=body; }
    };
    return { req, res, allowed: await gate(req,res) };
  };
}

async function logout(req, hostedBeta, fail = false) {
  const deleted = [];
  const route = createAuthApi({
    hostedBeta,
    endSession:async request => { assert.equal(request,req); if (fail) throw Error("write failed"); deleted.push("fake"); },
    sendJson:(_,status,body,headers)=>{assert.deepEqual(deleted,["fake"]); return { status,body,cookies:headers["set-cookie"] };}
  });
  return route(req, {}, new URL("/api/auth/logout",origin));
}

for (const hosted of [true,false]) test("beta logout respects hosted mode = " + hosted, async t => {
  const revocations = [];
  const gate = fixture(t,hosted,async req => revocations.push(req));
  const login = hosted
    ? await gate("GET", "/beta/callback?code=" + "a".repeat(43), "__Host-sb_beta_verifier=" + "b".repeat(43))
    : await gate("POST", "/beta/enter");
  const cookie = login.res.headers["set-cookie"][0].split(";")[0];
  const {req,allowed} = await gate("POST","/api/auth/logout",cookie);
  assert.equal(allowed,true);
  await assert.rejects(logout(req,hosted,true),/write failed/);
  const result = await logout(req,hosted);
  assert.equal(result.status,200);
  assert.equal(result.body.betaSignedOut, hosted ? true : undefined);
  if (hosted) {
    assert.equal(result.cookies.length,2);
    assert.equal(result.cookies[0],clearSessionCookie());
    assert.match(result.cookies[1],/^__Host-sb_beta_access=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);
  } else assert.equal(result.cookies,clearSessionCookie());
  const leave = await gate("POST","/beta/leave",cookie);
  assert.equal(leave.res.headers.location,hosted ? "/beta/signed-out" : "/beta");
  assert.equal((await gate("POST","/beta/leave",cookie,"https://other.example.test")).res.status,403);
  assert.deepEqual(revocations,[leave.req]);
  const landing = await gate("GET","/beta/signed-out");
  assert.equal(landing.res.status,hosted ? 200 : 303);
  if (hosted) {
    assert.match(landing.res.body,/href="\/beta"/);
    assert.equal(landing.res.headers.location,undefined);
    assert.equal(landing.res.headers["cache-control"],"private, no-store");
  }
  const missing = await gate("POST","/api/auth/logout");
  assert.equal(missing.res.status,403);
  assert.equal(missing.req.clearBetaAccessCookie,undefined);
});
test("ordinary site sign-out returns only the session cookie",async()=>{
  const result = await logout({clearBetaAccessCookie:"unused"},false);
  assert.equal(result.cookies,clearSessionCookie());
  assert.equal(result.body.betaSignedOut,undefined);
});

test("leaving beta revokes only the submitted local session and closes its open streams", async t => {
  const key = hashToken("local");
  const events = [];
  const client = tokenHash => ({ tokenHash, res: { end() { events.push("close:" + tokenHash); } } });
  const sessions = new Map([[key, { userId: "helper" }]]);
  const endSession = createEndSession({
    db: {
      async getSession(id) { return sessions.get(id); },
      async deleteSession(id) { assert.ok(sessions.delete(id)); events.push("delete"); }
    },
    classmateStreams: new Map([["helper", [client(key), client("other"), client(key)]]])
  });
  const gate = fixture(t, true, endSession);
  const cookie = SESSION_COOKIE + "=local";
  assert.equal((await gate("POST", "/beta/leave", cookie, "https://other.example.test")).res.status, 403);
  assert.equal((await gate("POST", "/beta/leave", "unrelated=local")).res.status, 303);
  assert.deepEqual(events, []);
  const leave = await gate("POST", "/beta/leave", cookie);
  assert.equal(leave.res.status, 303);
  assert.equal(leave.res.headers["set-cookie"][1], clearSessionCookie());
  assert.equal(sessions.size, 0);
  assert.equal((await gate("POST", "/beta/leave", cookie)).res.status, 303);
  assert.deepEqual(events, ["delete", "close:" + key, "close:" + key]);
});

test("failed beta session deletion cannot acknowledge logout or close streams", async t => {
  const key = hashToken("local");
  let closed = false;
  const gate = fixture(t, true, createEndSession({
    db: {
      async getSession() { return { userId: "helper" }; },
      async deleteSession() { throw Error("write failed"); }
    },
    classmateStreams: new Map([["helper", [{ tokenHash: key, res: { end() { closed = true; } } }]]])
  }));
  await assert.rejects(gate("POST", "/beta/leave", SESSION_COOKIE + "=local"), /write failed/);
  assert.equal(closed, false);
});
