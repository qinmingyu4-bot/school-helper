"use strict";
// Dedicated PM2 daemon, private home, loopback HTTP, no server egress.
// Requires a local PM2 executable, the locked npm cache and full Git history.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const source = path.resolve(__dirname, "../..");
const old = "ff972be8e4e96e1a6bf1989944274b0bcabf3480";
const rev = process.argv[2] || execFileSync("git", ["rev-parse","HEAD"], {cwd:source,encoding:"utf8"}).trim();
assert.match(rev, /^[0-9a-f]{40}$/);
const tmp = fs.realpathSync(fs.mkdtempSync("/tmp/sb-arch-test-"));
const root = path.join(tmp, "app"), bin = path.join(tmp,"bin"), home = path.join(tmp,"pm");
const failure = path.join(tmp,"probe"), live = path.join(root,".data","db.json");
const mode = process.argv[3] || "normal";
assert.ok(["normal","failed-probe","corrupt","failed-rollback","held","preflight","seal"].includes(mode));
const env = {
  PATH:bin+":"+path.dirname(process.execPath)+":"+process.env.PATH, HOME:tmp, TMPDIR:tmp,
  PM2_HOME:home, NODE_ENV:"test", GIT_CONFIG_NOSYSTEM:"1", npm_config_offline:"true",
  npm_config_cache:process.env.npm_config_cache || path.join(process.env.HOME, ".npm"),
  npm_config_audit:"false", npm_config_fund:"false", npm_config_ignore_scripts:"true"
};
const options = {cwd:root, env, timeout:170000, encoding:"utf8", maxBuffer:8*1024*1024,stdio:["pipe","pipe","pipe"]};
const run = (cmd,...args) => execFileSync(cmd,args,options).trim();
const script = (name, body) => fs.writeFileSync(path.join(bin,name),"#!/bin/sh\nset -eu\n"+body+"\n",{mode:0o700});
const current = () => run("git","rev-parse","HEAD");
const lock = () => fs.existsSync(path.join(root,".study-transition"));
const file = name => path.join(root,name);
const pm = (...args) => run("pm2",...args);
const writer = () => {
  const rows = JSON.parse(pm("jlist"));
  assert.equal(rows.length,1);
  assert.equal(rows[0].pm2_env.pm_cwd,root);
  return rows[0];
};
async function port() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const value = server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return value;
}
async function main() {
  fs.mkdirSync(root);
  fs.mkdirSync(bin);
  fs.mkdirSync(home,{mode:0o700});
  run("git","clone","--quiet","--no-checkout","--shared",source,".");
  run("git","switch","--detach",old);
  // Exercise the real release shell without touching host package or service configuration.
  script("sudo",'case "$*" in *" tee "*) cat >/dev/null;; esac');
  script("dpkg-query",'printf "install ok installed\\n%.0s" 1 2 3');
  assert.equal(run("sh","-c","command -v sudo"),path.join(bin,"sudo"));
  run("npm","ci","--omit=dev");
  const guard = run("git","show",rev+":scripts/check-rollback-pair.sh");
  function approve(recovery, target) {
    return spawnSync("bash",["-s","--",recovery,target],{...options,input:guard});
  }
  assert.equal(approve(old,rev).status,0);
  assert.notEqual(approve(rev,old).status,0);
  assert.notEqual(approve(run("git","rev-parse",rev+"^"),rev).status,0);
  const tree = run("git","rev-parse",rev+"^{tree}");
  const changed = run("git","-c","user.name=Fixture","-c","user.email=test@example.invalid",
    "commit-tree",tree,"-p",rev,"-m","unreviewed child");
  assert.notEqual(approve(old,changed).status,0);
  // Same parent as the reviewed candidate, but a different tree.
  env.GIT_INDEX_FILE = path.join(tmp,"other-index");
  run("git","read-tree",rev);
  run("git","update-index","--force-remove","lib/repositories/identity.js");
  const otherTree = run("git","write-tree");
  delete env.GIT_INDEX_FILE;
  const drift = run("git","-c","user.name=Fixture","-c","user.email=test@example.invalid",
    "commit-tree",otherTree,"-p",rev+"^","-m","wrong contents");
  assert.notEqual(approve(old,drift).status,0);
  const p = await port(), base = "http://127.0.0.1:"+p;
  fs.mkdirSync(file(".data"),{mode:0o700});
  fs.writeFileSync(live,JSON.stringify({users:{},courses:{},emailIndex:{},sessions:{},messages:{},documents:{}}),{mode:0o600});
  fs.writeFileSync(file(".env"),[
    "NODE_ENV=test","PORT="+p,"STUDYBRIDGE_DB=local","LOCAL_DB_FILE=.data/db.json","SESSION_SECRET="+randomUUID(),
    "LOCAL_DB_BACKUP_DISABLED=true","MAILBOX_SYNC_DISABLED=true","REQUIRE_INVITE_CODE=false","REQUIRE_EMAIL_VERIFICATION=false",
    "OPENAI_API_KEY=synthetic","OPENAI_WEB_SEARCH=false"
  ].join("\n")+"\n",{mode:0o600});
  run(process.execPath,"scripts/configure-web-push.js",file(".env"),"https://example.test","--ensure");
  const preload = path.join(tmp,"fixture.cjs");
  fs.writeFileSync(preload,`
    const http = require("node:http"), fs = require("node:fs"), net = require("node:net");
    const listen = http.Server.prototype.listen;
    http.Server.prototype.listen = function (p, host, ready) {
      if(Number(p)!==${p}) throw Error("Unexpected listener");
      return listen.call(this,p,"127.0.0.1",ready);
    };
    net.Socket.prototype.connect = () => { throw Error("Test egress denied"); };
    const health = require(process.cwd()+"/lib/service-health");
    const make = health.createServiceHealth;
    health.createServiceHealth = opt => {
      const check = make(opt);
      return async () => {
        const fail = ${JSON.stringify(failure)};
        if(fs.existsSync(fail) && fs.readFileSync(fail,"utf8") === String(fs.existsSync("lib/release-journal.js"))) {
          const result = await check();
          return {...result, db:"unexpected"};
        }
        return check();
      };
    };
    process.once("exit", () => {
      const task = ${JSON.stringify(failure)}+".on-stop";
      if (fs.existsSync(task)) {
        const name = fs.readFileSync(task,"utf8");
        if(!name.startsWith(".data/material-files/") || name.includes("..")) throw Error("Unexpected test file");
        fs.writeFileSync(name,"invalid");
      }
    });
    require(process.cwd()+"/tests/fixtures/echo-ai.js");
  `);
  pm("start","server.js","--name","studybridge","--kill-timeout","45000","--node-args","--require="+preload);
  const call = async (api,cookie="",body,status=200) => {
    const res = await fetch(base+api,{redirect:"error",method:body?"POST":"GET", headers:{cookie,connection:"close","content-type":"application/json"},
      body:body?JSON.stringify(body):undefined, signal:AbortSignal.timeout(6000)});
    assert.equal(res.status,status,api+" got "+res.status);
    return {data:await res.json(), cookie:res.headers.get("set-cookie")?.split(";")[0]};
  };
  const password = "Synthetic-Only-"+randomUUID();
  const register = name => call("/api/auth/register","",{name,email:name+"@example.test",password,passwordConfirm:password},201);
  for(let i=0;i<45;i++) {
    try { if ((await call("/api/health")).data.ok) break; } catch {}
    await delay(200);
  }
  assert.equal(writer().pm2_env.status,"online");
  const alice = await register("alice");
  const before = (await call("/api/courses",alice.cookie,{name:"Existing"},201)).data.course.id;
  function switchCode(rollback, expectSuccess) {
    const args = ["-s","--",rollback?old:rev,root,rollback?"--rollback":"--keep-paused"];
    const input = run("git","show",rev+":scripts/deploy-release.sh");
    const start = Date.now();
    const result = spawnSync("bash",args,{...options,input});
    const ms = Date.now()-start;
    console.log(mode, rollback?"rollback":"forward", "ms",ms,"exit",result.status);
    if(result.error) throw result.error;
    if((result.status===0)!==expectSuccess) {
      console.error((result.stdout+"\n"+result.stderr).slice(-1400));
      throw Error("Unexpected deployment result");
    }
    assert.ok(ms<300000);
  }
  if(mode==="failed-probe") fs.writeFileSync(failure,"true");
  switchCode(false,mode!=="failed-probe");
  if(mode==="failed-probe") {
    assert.equal(current(),old);
    assert.ok(!lock());
    assert.ok(!fs.existsSync(file(".studybridge-recovery.json")));
    assert.equal((await call("/api/me",alice.cookie)).data.user.id,alice.data.user.id);
    return;
  }
  assert.equal(current(),rev);
  assert.ok(lock());
  if(mode==="held") {
    switchCode(true,true);
    assert.equal(current(),old);
    assert.ok(!lock());
    assert.equal((await call("/api/me",alice.cookie)).data.user.id,alice.data.user.id);
    return;
  }
  run(process.execPath,"scripts/finish-release.js",rev);
  assert.ok(!lock());
  const bob = await register("bob");
  const course = (await call("/api/courses",bob.cookie,{name:"New course"},201)).data.course.id;
  const api = "/api/courses/"+course+"/documents";
  const upload = (await call(api,bob.cookie,{name:"new.txt",dataUrl:Buffer.from("new user data").toString("base64")},201)).data.document;
  const work = await call("/api/schedule/import",bob.cookie,{items:[{title:"Test",kind:"TUT",course:"Math",startsAt:"2027-01-12T10:00",endsAt:"2027-01-12T11:00"}],timeZone:"America/Toronto",source:"test.pdf"});
  assert.equal(work.data.saved,1);
  let job, request;
  const chat = "/api/courses/"+course+"/chat";
  if (mode==="normal") {
    request = { background:true, stream:true, requestId:"arch-replay-synthetic", mode:"guided",
      message:"请解答整套题，保留过程和出处。", attachments:[{ name:"20-questions.txt",kind:"text",
        text:Array.from({length:20},(_,i)=>(i+1)+". Explain opportunity cost.\n(a) State the idea.\n(b) Calculate the result.").join("\n") }] };
    job = (await call(chat,bob.cookie,request,202)).data.job.id;
  }
  const recover = JSON.parse(fs.readFileSync(file(".studybridge-recovery.json")));
  const backup = path.dirname(recover.dir);
  if(mode==="seal") {
    const end = ["scripts/release-replay.js","seal",root,path.dirname(backup),old,rev];
    assert.throws(()=>run(process.execPath,...end));
    run(process.execPath,"scripts/study-transition.js","hold",root,rev);
    run(process.execPath,"scripts/study-transition.js","stop",root,rev);
    run(process.execPath,...end);
    assert.ok(!fs.existsSync(file(".studybridge-recovery.json")));
    assert.ok(lock());
    assert.equal(writer().pm2_env.status,"stopped");
    pm("restart","studybridge","--update-env");
    for(let i=0;i<45;i++) {
      try { if ((await call("/api/health")).data.ok) break; } catch {}
      await delay(200);
    }
    run(process.execPath,"scripts/finish-release.js",rev);
    assert.equal((await call("/api/me",bob.cookie)).data.user.id,bob.data.user.id);
    assert.equal((await call(api+"/"+upload.id,bob.cookie)).data.document.text,upload.text);
    return;
  }
  if(["corrupt","preflight"].includes(mode)) {
    const {name} = (await require("../../lib/local-backup").verifyLive(live)).materialFiles[0];
    if(mode==="corrupt") fs.writeFileSync(failure+".on-stop",".data/material-files/"+name);
    else fs.writeFileSync(file(".data/material-files/"+name),"invalid");
  }
  if(mode==="failed-rollback") fs.writeFileSync(failure,"false");
  switchCode(true,mode==="normal");
  if(mode==="preflight") {
    assert.equal(current(),rev);
    assert.equal(writer().pm2_env.status,"online");
    assert.ok(!lock());
  } else if(mode==="corrupt") {
    assert.equal(current(),rev);
    assert.ok(lock());
    assert.equal(writer().pm2_env.status,"stopped");
  } else if(mode==="failed-rollback") {
    assert.equal(current(),rev);
    console.log("After unsuccessful rollback:",writer().pm2_env.status,"held:",lock());
    if(lock()) assert.equal(writer().pm2_env.status,"stopped");
    else assert.equal((await call("/api/me",bob.cookie)).data.user.id,bob.data.user.id);
  } else {
    assert.equal(current(),old);
    assert.ok(!lock());
    assert.equal(writer().pm2_env.status,"online");
    assert.ok(!fs.existsSync(file(".studybridge-recovery.json")));
    const readLive = () => JSON.parse(fs.readFileSync(live,"utf8"));
    const receipts = readLive().aiCosts;
    assert.ok(Object.values(receipts).flatMap(day=>Object.values(day)).length > 0);
    assert.equal((await call("/api/courses/"+course+"/study-jobs/"+job,bob.cookie)).data.job.completed,20);
    const history = (await call("/api/courses/"+course+"/messages",bob.cookie)).data.messages;
    assert.equal(history.length,2);
    assert.ok(history[1].content.includes("20/20"));
    assert.equal((await call(chat,bob.cookie,request,202)).data.job.id,job);
    assert.deepEqual(readLive().aiCosts,receipts);
    assert.equal(Object.keys(readLive().studyJobs).length,1);
    assert.equal((await call("/api/me",bob.cookie)).data.user.id,bob.data.user.id);
    assert.equal((await call("/api/schedule/items",bob.cookie)).data.items.filter(d=>d.title==="Test").length,1);
    const again = await call("/api/auth/login","",{identifier:"bob@example.test", password});
    assert.equal(again.data.user.id,bob.data.user.id);
    assert.equal((await call(api+"/"+upload.id,again.cookie)).data.document.text,upload.text);
    assert.equal((await call("/api/courses/"+before+"/documents",alice.cookie)).data.documents.length,0);
    await call(api,alice.cookie,undefined,404);
  }
  const result = await require("../../scripts/release-replay").reconstruct(backup,path.join(tmp,"proof"));
  assert.equal(result.evidenceOnly,false);
  const db = JSON.parse(fs.readFileSync(path.join(tmp,"proof","recovered","database.json")));
  assert.equal(db.users[bob.data.user.id].email,"bob@example.test");
  assert.equal(db.documents[upload.id].userId,bob.data.user.id);
  if(job) {
    assert.deepEqual(db.aiCosts,JSON.parse(fs.readFileSync(live)).aiCosts);
    assert.equal(Object.keys(db.studyJobs).length,1);
  }
  assert.ok(Object.values(db.documents).some(d=>d.type==="Schedule" && d.userId===bob.data.user.id));
  console.log("Verified independent reconstruction",result.count,"events");
}
main().then(()=>console.log("PASS",mode)).catch(e=>{
  console.error(String(e.stack).slice(0,800),e.cause?.code || "");
  for(const name of ["studybridge-error.log","studybridge-out.log"]) {
    const log = path.join(home,"logs",name);
    if(fs.existsSync(log))console.error(fs.readFileSync(log,"utf8").slice(-540));
  }
  process.exitCode=1;
}).finally(()=>{
  if(fs.existsSync(path.join(home,"pm2.pid"))) pm("kill");
  fs.rmSync(tmp,{recursive:true,force:true});
});
