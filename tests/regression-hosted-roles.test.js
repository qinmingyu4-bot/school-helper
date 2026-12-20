"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { compileFunction } = require("node:vm");
const { MessageChannel, Worker, parentPort, workerData } = require("node:worker_threads");

const mainOrigin = "https://main.example.test", betaOrigin = "https://beta.example.test";
const invites = "/api/admin/invites", upgrade = "/api/admin/plus-grants";
const email = id => id + "@example.test";

// The two unstarted application instances have separate secrets and stores.
// All requests, including the main-site identity checks, use in-memory messages.
async function request(port, url, options = {}) {
  const reply = once(port, "message");
  port.postMessage({ url, ...options });
  const [response] = await reply;
  return response;
}

async function start() {
  const { mainPort, password } = workerData;
  const offline = () => { throw Error("Unexpected network operation in isolated replay"); };
  require("node:net").Socket.prototype.connect = offline;
  require("node:net").Server.prototype.listen = offline;
  global.fetch = async (url, options) => {
    if (!mainPort || url.origin !== mainOrigin || options.method !== "POST" ||
        !["/api/internal/beta-sign-in", "/api/internal/beta-role"].includes(url.pathname)) return offline();
    const result = await request(mainPort, url.pathname, {
      body:JSON.parse(options.body), headers:options.headers
    });
    return new Response(JSON.stringify(result.data), {status:result.status});
  };

  const file = require.resolve("../server.js");
  const source = await fs.readFile(file, "utf8");
  const stop = source.indexOf("staticAssets.prepare().then(");
  assert.ok(stop > source.indexOf("async function handleRequest("));
  const open = compileFunction(source.slice(0,stop) +
    "\nreturn {db,betaGate,handleRequest,routeApi,serveStatic};",["require","__dirname"],{filename:file});
  const app = open(createRequire(file),path.dirname(process.env.LOCAL_DB_FILE));
  if (!mainPort) {
    const passwordHash = await require("../lib/security").hashPassword(password);
    for (const id of ["owner","helper","student"]) {
      await app.db.createUser({ id, name:id, email:email(id), profile:{sbId:id.padEnd(8,"0")},
        passwordHash, role:id === "helper" ? "co-admin" : "student" });
    }
  }
  function serve(port) {
    port.on("message",async ({url, cookie="", method, body, headers})=>{
      const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
      const origin = process.env.APP_BASE_URL;
      Object.assign(req,{url,method:method || (body ? "POST" : "GET"),socket:{remoteAddress:"127.0.0.1"},
        headers:{cookie,origin,host:new URL(origin).host,"content-type":"application/json",...headers}});
      const result = {headers:{}};
      const res = {
        setHeader(name,value){result.headers[name.toLowerCase()]=value;},
        writeHead(status,headers){result.status=status;Object.assign(result.headers,headers);},
        end(text){if (text && result.headers["content-type"]?.includes("application/json")) result.data=JSON.parse(text);}
      };
      await app.handleRequest(res,async()=>{
        if (app.betaGate && await app.betaGate(req,res) !== true) return;
        return url.startsWith("/api/") ? app.routeApi(req,res) : app.serveStatic(req,res);
      });
      port.postMessage(result);
    });
  }
  serve(parentPort);
  if (!mainPort) serve(workerData.betaPort);
}

const cookies = res => [res.headers["set-cookie"]].flat().map(c=>c.split(";")[0]);
const relative = (url,expected) => {
  const target = new URL(url);
  assert.equal(target.origin,expected);
  return target.pathname+target.search;
};

async function replay(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"sb-hosted-roles-"));
  const password = randomUUID(), key = randomUUID();
  const {port1,port2} = new MessageChannel();
  const env = {NODE_ENV:"test",HOME:dir,TMPDIR:dir,LOCAL_DB_BACKUP_DISABLED:"true",
    STUDYBRIDGE_DB:"local",BETA_ROLE_KEY:key,ADMIN_EMAILS:email("owner")};
  const main = new Worker(__filename,{env:{...env,SESSION_SECRET:randomUUID(),APP_BASE_URL:mainOrigin,
    BETA_PREVIEW_ORIGIN:betaOrigin,LOCAL_DB_FILE:path.join(dir,"main.json")},
    workerData:{password,betaPort:port1},transferList:[port1]});
  const beta = new Worker(__filename,{env:{...env,SESSION_SECRET:randomUUID(),APP_BASE_URL:betaOrigin,
    BETA_ROLE_ORIGIN:mainOrigin,STUDYBRIDGE_PRIVATE_BETA:"true",LOCAL_DB_FILE:path.join(dir,"beta.json")},
    workerData:{mainPort:port2},transferList:[port2]});
  t.after(async()=>{
    await Promise.all([main.terminate(),beta.terminate()]);
    await fs.rm(dir,{recursive:true,force:true});
  });
  async function login(id) {
    const res = await request(main,"/api/auth/login",{body:{email:email(id),password}});
    assert.equal(res.status,200);
    return cookies(res)[0];
  }
  const helper = await login("helper"), owner = await login("owner"), student = await login("student");
  async function enter(cookie) {
    const start = await request(beta,"/beta");
    const auth = await request(main,relative(start.headers.location,mainOrigin),{cookie});
    if (cookie === student) return assert.equal(auth.status,403);
    const callback = relative(auth.headers.location,betaOrigin);
    const browser = {cookie:cookies(start)[0]};
    const res = await request(beta,callback,browser);
    assert.equal(res.status,303);
    assert.equal(res.headers.location,"/app");
    assert.equal((await request(beta,callback,browser)).status,403);
    return cookies(res).slice(0,2);
  }
  await enter(student);
  await t.test("hosted beta exits revoke only the active private session and wait for explicit re-entry", async () => {
    const cleared = out => {
      const values = out.headers["set-cookie"];
      assert.equal(values.length, 2);
      assert.deepEqual(cookies(out).sort(), ["__Host-sb_beta_access=", "sb_beta_session="]);
      for (const value of values) assert.match(value, /Max-Age=0/);
    };
    const current = cookie => request(beta,"/api/me",{cookie});
    const first = (await enter(helper)).join("; ");
    assert.equal((await current(first)).status,200);
    const blocked = await request(beta,"/beta/leave",{cookie:first,method:"POST",headers:{origin:mainOrigin}});
    assert.equal(blocked.status,403);
    assert.equal((await current(first)).status,200);
    const apiExit = await request(beta,"/api/auth/logout",{cookie:first,method:"POST"});
    assert.equal(apiExit.status,200);
    assert.equal(apiExit.data.betaSignedOut,true);
    cleared(apiExit);
    assert.equal((await current(first)).status,401);
    const signedOut = await request(beta,"/beta/signed-out");
    assert.equal(signedOut.status,200);
    assert.equal(signedOut.headers.location,undefined);
    assert.equal(signedOut.headers["cache-control"],"private, no-store");
    const second = (await enter(helper)).join("; ");
    assert.equal((await current(second)).status,200);
    const formExit = await request(beta,"/beta/leave",{cookie:second,method:"POST"});
    assert.equal(formExit.status,303);
    assert.equal(formExit.headers.location,"/beta/signed-out");
    cleared(formExit);
    assert.equal((await current(second)).status,401);
    assert.equal((await request(main,"/api/me",{cookie:helper})).status,200);
    const ordinary = await login("student");
    const result = await request(main,"/api/auth/logout",{cookie:ordinary,method:"POST"});
    assert.equal(result.status,200);
    assert.equal(result.data.betaSignedOut,undefined);
    assert.deepEqual(cookies(result),["sb_session="]);
    assert.equal((await request(main,"/api/me",{cookie:ordinary})).status,401);
  });
  const [ticket,session] = await enter(helper);
  const [ownerTicket,ownerSession] = await enter(owner);
  const cookie = ticket+"; "+session;
  const get = (url, identity=cookie) => request(beta,url,{cookie:identity});
  assert.equal((await get("/api/me")).data.user.role,"co-admin");
  assert.equal((await get("/api/admin/overview")).status,403);
  assert.equal((await get("/api/me",ticket+"; "+ownerSession)).status,401);
  assert.equal((await get("/api/me",ownerTicket+"; "+session)).status,401);
  assert.equal((await get("/api/me",session)).status,403);

  const list = (await get(invites)).data;
  assert.equal(list.mainGrantUrl,mainOrigin+"/app?page=admin");
  assert.equal(list.quota,undefined);
  for (const url of [invites,upgrade]) {
    const blocked = await request(beta,url,{cookie,headers:{"x-csrf-token":list.csrfToken},
      body:{actorId:list.actorId,requestId:randomUUID(),...(url === upgrade ? {email:email("student")} : {})}});
    assert.equal(blocked.status,403);
    assert.match(blocked.data.error,/主站/);
  }
  assert.equal((await get(invites)).data.invites.length,0);
  const account = (await request(main,invites,{cookie:helper})).data;
  assert.equal(account.quota.remaining,3);
  async function issue(id,url=invites) {
    return request(main,url,{cookie:helper,headers:{"x-csrf-token":account.csrfToken},
      body:{actorId:account.actorId,month:account.quota.month,requestId:id,...(url===upgrade ? {email:email("student")} : {})}});
  }
  assert.equal((await issue("first")).data.quota.remaining,2);
  assert.equal((await issue("second",upgrade)).data.quota.remaining,1);
  assert.equal((await issue("last")).data.quota.remaining,0);
  assert.equal((await issue("next")).status,409);
  assert.equal((await get(invites)).data.invites.length,0);

  const overview = (await request(main,"/api/admin/overview",{cookie:owner})).data;
  const revoked = await request(main,"/api/admin/users/helper/membership",{
    method:"PATCH",cookie:owner,headers:{"x-csrf-token":overview.membershipCsrfToken},
    body:{actorId:"owner",accessLevel:"standard",expectedLevel:"co-admin"}
  });
  assert.equal(revoked.status,200);
  assert.equal((await get(invites)).status,403);
  assert.equal((await request(main,invites,{cookie:helper})).status,403);
}

if (workerData?.betaPort || workerData?.mainPort) start().catch(e=>{ throw e; });
else require("node:test")("03 hosted beta: main login, role checks, one Plus quota and revocation",{timeout:30000},replay);
