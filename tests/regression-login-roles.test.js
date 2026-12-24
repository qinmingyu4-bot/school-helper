"use strict";
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { promisify } = require("node:util");
const { compileFunction } = require("node:vm");

// Use the application request handlers with an in-memory transport. Run in
// a separate process with no inherited provider settings, .env, or listeners.
async function exercise() {
  const offline = () => { throw new Error("External request during account replay"); };
  require("node:net").Socket.prototype.connect = offline;
  require("node:net").Server.prototype.listen = offline;
  global.fetch = offline;
  const file = process.env.LOCAL_DB_FILE;
  const { hashPassword, SESSION_COOKIE } = require("../lib/security");
  const password = randomUUID(), passwordHash = await hashPassword(password);
  const table = [
    ["ordinary","student","standard"], ["plus","student","plus"],
    ["pro","student","pro"], ["helper","co-admin","pro"],
    ["creator","admin","plus"]
  ];
  const users = {}, emailIndex = {};
  for (const [id, role, membershipTier] of table) {
    const email = id + "@example.test";
    emailIndex[email] = id;
    users[id] = { id, email, passwordHash, membershipTier, name:id, profile:{sbId:id.padEnd(8,"0")},
      role:role === "admin" ? "student" : role };
  }
  await fs.writeFile(file,JSON.stringify({ users,emailIndex,sessions:{},courses:{},documents:{},messages:{} }),{flag:"wx"});
  const entry = require.resolve("../server.js");
  const source = await fs.readFile(entry, "utf8");
  const stop = source.indexOf("staticAssets.prepare().then(");
  assert.ok(stop > source.indexOf("async function routeApi("));
  const load = compileFunction(source.slice(0,stop)+"\nreturn routeApi;",["require","__dirname"],{filename:entry});
  // Resolution of application modules stays in the checkout. The environment
  // file lookup and any data paths resolve to the new, disposable directory.
  const open = () => load(createRequire(entry),path.dirname(file));
  let handler = open();
  async function call(url, cookie = "", body, extra={}) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req,{url,method:body?"POST":"GET",socket:{remoteAddress:"127.0.0.1"},
      headers:{host:"localhost",cookie,...extra,"content-type":"application/json"}});
    const result = {headers:{}};
    await handler(req,{
      setHeader(k,v){result.headers[k.toLowerCase()]=v;},
      writeHead(status,headers){result.status=status;Object.assign(result.headers,headers);},
      end(text){result.data=JSON.parse(text);}
    });
    return result;
  }
  const cookies = new Map();
  assert.equal((await call("/api/me")).status,401);
  for (const [id,role,tier] of table) {
    for (const identifier of [users[id].email,users[id].profile.sbId]) {
      const login = await call("/api/auth/login","",{identifier,password});
      assert.equal(login.status,200,id);
      assert.equal(login.data.user.id,id);
      assert.equal(login.data.user.role,role);
      assert.equal(login.data.user.membershipTier,role==="student" ? tier : role);
      assert.equal("passwordHash" in login.data.user,false);
      const value = login.headers["set-cookie"].find(x=>x.startsWith(SESSION_COOKIE+"="));
      assert.match(value,/HttpOnly/i);
      const cookie = value.split(";")[0];
      if (cookies.has(id)) {
        assert.equal((await call("/api/auth/logout",cookie,{})).status,200);
        assert.equal((await call("/api/me",cookie)).status,401);
      } else cookies.set(id,cookie);
    }
  }
  handler = open();
  for (const [id,role,tier] of table) {
    const cookie = cookies.get(id);
    const me = await call("/api/me",cookie);
    assert.equal(me.status,200);
    assert.deepEqual([me.data.user.id,me.data.user.role,me.data.user.membershipTier],[id,role,role==="student" ? tier : role]);
    assert.match(me.headers["cache-control"],/no-store/);
    assert.equal((await call("/api/admin/invites",cookie)).status,role==="student" ? 403 : 200,id);
    assert.equal((await call("/api/admin/storage",cookie)).status,role==="admin" ? 200 : 403,id);
  }
  // This route-level check intentionally does not import a quota module.
  // It can replay the same four operations against older server revisions.
  const helper = cookies.get("helper");
  const overview = (await call("/api/admin/invites",helper)).data;
  const statuses = [];
  const inviteHeaders = {"x-csrf-token":overview.csrfToken};
  for (let i=0; i<4; i++) {
    const body = {role:"student", actorId:overview.actorId, requestId:"slot"+i};
    if (overview.quota) body.month = overview.quota.month;
    try {
      statuses.push((await call("/api/admin/invites",helper,body,inviteHeaders)).status);
    } catch(error) {
      if (!error.statusCode) throw error;
      statuses.push(error.statusCode);
    }
  }
  const issued = (await call("/api/admin/invites",helper)).data.invites.length;
  assert.deepEqual(statuses,[201,201,201,409]);
  assert.equal(issued,3);
  assert.equal((await call("/api/auth/logout",cookies.get("creator"),{})).status,200);
  handler = open();
  assert.equal((await call("/api/admin/storage",cookies.get("creator"))).status,401);
  assert.equal((await call("/api/me",cookies.get("ordinary"))).data.user.id,"ordinary");
}

if (process.argv[2] === "--replay-roles") {
  exercise().catch(error=>{console.error(error);process.exitCode=1;});
} else {
  require("node:test")("03 accounts: five roles, email and SB ID sign-in, session isolation, logout and monthly invitation limit",async t=>{
    const root = await fs.mkdtemp(path.join(os.tmpdir(),"sb-role-replay-"));
    t.after(()=>fs.rm(root,{recursive:true,force:true}));
    await promisify(execFile)(process.execPath,[__filename,"--replay-roles"],{
      cwd:root,timeout:30000,env:{HOME:root,TMPDIR:root,NODE_ENV:"test",STUDYBRIDGE_DB:"local",
        LOCAL_DB_FILE:path.join(root,"data.json"),LOCAL_DB_BACKUP_DISABLED:"true",
        ADMIN_EMAILS:"creator@example.test",SESSION_SECRET:randomUUID(),APP_BASE_URL:"http://localhost"}
    });
  });
}
