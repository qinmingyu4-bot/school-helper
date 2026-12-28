"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { admission, paused, watch } = require("../lib/study-transition");
const { transition } = require("../scripts/study-transition");
const { createStudyJobs } = require("../lib/study-jobs");
const tag = "a".repeat(40);
const healthyDb = { local: { saveFailures: 0, lastSaveFailed: false } };
const options = { processId: () => process.pid, poll: 5, timeout: 2000 };

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"sb-hold-"));
  const gate = admission(root), providers = new Set(), pending = [];
  const db = {local: {pending: Promise.resolve(),read: async pick => pick({})}, pendingStudyJobs: async () => pending,
    getStudyJob: async () => ({status:"completed",id:"readable"})};
  const jobs = createStudyJobs({ db, admission:gate });
  const close = watch(root, () => jobs.drained(providers), 5);
  t.after(async () => { close(); await jobs.stop(); await fs.rm(root, {recursive:true,force:true}); });
  return {root, gate, jobs, providers, pending, db, close};
}

test("hold stops admission and retries, not reads or in-flight settlement", async t => {
  const {root,gate,jobs,providers,pending,db} = await fixture(t);
  let finish, persist;
  const writing = gate.enter(() => new Promise(resolve => { finish=resolve; }));
  let ready = false;
  const hold = transition("hold",root,tag,options).then(() => {ready=true;});
  const until = Date.now()+1000;
  while (!paused(root)) { assert.ok(Date.now()<until); await delay(5); }
  await assert.rejects(jobs.create(),{statusCode:503});
  await assert.rejects(jobs.retry({status:"partial"}),{statusCode:503});
  assert.equal((await jobs.get("a","b","readable")).id, "readable");
  assert.equal(await jobs.drained(providers),false);
  pending.push({status:"running"});
  finish(); await writing;
  assert.equal(await jobs.drained(providers),false);
  providers.add("pending usage");
  pending.pop();
  assert.equal(await jobs.drained(providers),false);
  db.local.pending = new Promise(resolve => {persist=resolve;});
  providers.clear();
  await delay(35);
  assert.equal(ready,false);
  persist();
  await hold;
  assert.equal(paused(root),true);
  await assert.rejects(transition("hold",root,tag,options), {code:"EEXIST"});
  await assert.rejects(transition("resume",root,"b".repeat(40),options),/Wrong release/);
  assert.equal(paused(root),true);
  await transition("resume",root,tag,options);
  assert.equal(await gate.enter(async () => 42),42);
});

test("a failed read or worker replacement cancels the hold before stopping the old app", async t => {
  const {root,db} = await fixture(t);
  db.pendingStudyJobs = async () => { throw Error("read unavailable"); };
  await assert.rejects(transition("hold",root,tag,{...options,timeout:65}),/did not drain/);
  assert.equal(paused(root),false);
  db.pendingStudyJobs = async () => [];
  let calls = 0;
  await assert.rejects(transition("hold",root,tag,{...options, processId: () => process.pid + calls++}),/process changed/);
  assert.equal(paused(root),false);
});

test("resume needs a fresh response, even from the same PID", async t => {
  const {root,close} = await fixture(t);
  await transition("hold",root,tag,options);
  close();
  await assert.rejects(transition("resume",root,tag,{...options,timeout:70}),/did not drain/);
  assert.equal(paused(root),true);
});

test("ambiguous or corrupt saved IDs cannot start a new paid operation", async () => {
  const ctx = {user:{id:"a"},course:{id:"b"},conversationId:"c",mode:"guided",message:"text",attachments:[]};
  const key="retry-one";
  const hash = input => require("node:crypto").createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const id="task_"+hash(["a","b","c",key]).slice(0,40);
  const original = {id, status:"completed", fingerprint:hash(["text","guided",[],null])};
  for (const aliases of [[id],{},["broken"]]) {
    const db = {listStudyJobs:async()=>[original,{...original,id:"another",requestAliases:aliases}]};
    const jobs = createStudyJobs({db,admitUpload:()=>assert.fail("unexpected admission")});
    await assert.rejects(jobs.create(ctx,{},key),{statusCode:409});
  }
});

test("unsettled durable costs block the acknowledgement after a worker restart", async t => {
  const {db,jobs}=await fixture(t);
  const hold = {holds:{a:{studyToken:"in-flight"}}};
  for (const state of [
    {aiCostControl:{guard:hold}},
    {aiUsage:{student:{periods:{first:hold}}}},
    {aiCosts:{today:{one:{studyToken:"s",status:"pending"}}}}
  ]) {
    db.local.read = async pick => pick(state);
    assert.equal(await jobs.drained(new Set()),false);
  }
  db.local.read = async pick => pick({aiCosts:{today:{one:{studyToken:"s",status:"unknown"}}}});
  assert.equal(await jobs.drained(new Set()),true);
  db.dynamo = {};
  assert.equal(await jobs.drained(new Set()),false);
});

test("offline handover checks the exact current snapshot, terminal jobs and original ledger", async t => {
  const {verifyBootstrap,ready} = require("../scripts/verify-study-bootstrap");
  const {backupRelease} = require("../scripts/release-backup");
  const {restore} = require("../lib/local-backup");
  const {root} = await fixture(t);
  const app = path.join(root,"app"), directory = path.join(root,"backup");
  const db = path.join(app,".data/studybridge.json"), next = "b".repeat(40);
  const state = {users:{},courses:{},documents:{},messages:{},studyJobs:{task:{status:"completed"}}};
  await fs.mkdir(path.dirname(db),{recursive:true});
  await fs.writeFile(db,JSON.stringify(state));
  await backupRelease({root:app,directory,env:{},previousCommit:tag,targetCommit:next});
  await restore(directory,path.join(root,"restored"));
  await verifyBootstrap(db,directory,tag,next);
  await assert.rejects(verifyBootstrap(db,directory,next,tag),/mismatch/);
  for (const status of ["queued","accepting","planning","running","unrecognized"]) {
    assert.equal(ready({studyJobs:{a:{status}}}),false);
  }
  assert.equal(ready({studySlots:{a:{expiresAt:Date.now()+50000}}}),false);
  assert.equal(ready({studyJobs:{task:{status:"partial",interruptions:["unresolved"]}}}),false);
  assert.equal(ready({aiCosts:{today:{one:{status:"pending",studyToken:"unsettled"}}}}),false);
  state.messages.later = {content:"must keep this new message"};
  await fs.writeFile(db,JSON.stringify(state));
  await assert.rejects(verifyBootstrap(db,directory,tag,next),/Database changed/);
  assert.deepEqual(JSON.parse(await fs.readFile(db,"utf8")),state);
});

test("ordinary handover also checks persisted claims, not just an empty live queue", async t => {
  const { db, jobs } = await fixture(t);
  const canceled = { id: "a", userId: "u", status: "canceled" };
  const state = job => ({ studyJobs: { a: job } });
  for (const sample of [
    state({ status: "unrecognized" }),
    state({ ...canceled, interruptions: ["unresolved"] }),
    state({ ...canceled, receiptConflict: { id: "disputed" } }),
    state({ ...canceled, batches: [{ status: "running", token: "missing" }] }),
    state({ status: "completed", batches: [{ status: "unrecognized" }] }),
    { studySlots: { a: { expiresAt: Date.now() + 50000 } } }
  ]) {
    db.local.read = async pick => pick(sample);
    assert.equal(await jobs.drained(new Set()), false);
  }
  db.local.read = async pick => pick({ ...state(canceled), studySlots: { a: { expiresAt: 0 } } });
  assert.equal(await jobs.drained(new Set()), true);
});

test("only the stopped writer can confirm a fresh drain challenge", async t => {
  const { acknowledgeStop } = require("../lib/study-transition");
  const { stopWriter } = require("../scripts/study-transition");
  for (const failure of ["", "forced", "wrong receipt", "still active", "exit error", "wrong tag", "replaced"]) {
    const { root } = await fixture(t);
    await acknowledgeStop(root, healthyDb);
    await transition("hold", root, tag, options);
    const folder = path.join(root, ".study-transition");
    const calls = [];
    const run = stopWriter(root, failure === "wrong tag" ? "b".repeat(40) : tag, false, {
      getPid: () => process.pid + Number(failure === "replaced"),
      async stop() {
        calls.push("stop");
        if (failure === "wrong receipt") await fs.writeFile(path.join(folder,"0".repeat(48) + "." + process.pid),"drained-v1");
        else if (failure !== "forced") await acknowledgeStop(root, healthyDb);
      },
      inspect: () => ({pid: failure === "still active" ? process.pid : 0,
        pm2_env:{status:"stopped", exit_code: failure === "exit error" ? 1 : 0}})
    });
    if (failure) await assert.rejects(run);
    else await run;
    assert.equal(calls.length, ["wrong tag","replaced"].includes(failure) ? 0 : 1);
    assert.equal(paused(root), true);
  }
});

test("a superseded hold must not remove another release's pause", async t => {
  const {root} = await fixture(t);
  const owner = path.join(root, ".study-transition", "release");
  let checks = 0;
  await assert.rejects(transition("hold", root, tag, {...options, processId() {
    if (++checks === 2) require("node:fs").writeFileSync(owner, "b".repeat(40));
    return process.pid;
  }}), /process changed/);
  assert.equal(await fs.readFile(owner, "utf8"), "b".repeat(40));
});

for (const candidate of [false, true]) test("replacement before stop blocks the command and resume, candidate=" + candidate, async t => {
  const {root} = await fixture(t);
  await transition("hold", root, tag, options);
  let pid = process.pid, stops = 0;
  const {stopWriter} = require("../scripts/study-transition");
  await assert.rejects(stopWriter(root, tag, candidate, {
    getPid: () => pid++,
    stop: () => { stops++; throw Error("must not stop a replacement"); }
  }));
  assert.equal(stops, 0);
  await assert.rejects(transition("resume", root, tag, options));
  assert.equal(paused(root), true);
});

test("pending stop evidence prevents reopening after a failed exit", async t => {
  const {root} = await fixture(t);
  await transition("hold", root, tag, options);
  await fs.writeFile(path.join(root, ".study-transition", "stop.1"), "a".repeat(48));
  await assert.rejects(transition("resume", root, tag, options));
  assert.equal(paused(root), true);
});

test("an alternate process name cannot hide a second writer in the checkout", () => {
  const {singleInstance} = require("../scripts/study-transition");
  const app = {name:"studybridge", pid:10, pm2_env:{pm_cwd:"/example/app", exec_mode:"fork_mode",status:"online"}};
  const other = {...app, name:"spare", pid:11};
  assert.equal(singleInstance("/example/app", [app]), app);
  assert.throws(() => singleInstance("/example/app", [other]));
  assert.throws(() => singleInstance("/example/app", [app,other]));
  assert.equal(singleInstance("/example/app", [app, {...other, pm2_env:{...other.pm2_env, pm_cwd:"/example/beta"}}]), app);
});

test("a parallel resume cannot remove an in-flight shutdown challenge", async t => {
  const {root} = await fixture(t);
  await transition("hold",root,tag,options);
  const { stopWriter } = require("../scripts/study-transition");
  await stopWriter(root,tag,false,{
    getPid: () => process.pid,
    async stop() {
      await assert.rejects(transition("resume",root,tag,options), {code:"EEXIST"});
      await require("../lib/study-transition").acknowledgeStop(root, healthyDb);
    },
    inspect: () => ({pid:0,pm2_env:{status:"stopped",exit_code:0}})
  });
  assert.equal(paused(root),true);
  await transition("resume",root,tag,options);
  assert.equal(paused(root),false);
});

test("a later save cannot clear an earlier failed mutation for a controlled handover", async t => {
  const { LocalStore } = require("../lib/local-store");
  const transition = require("../lib/study-transition");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prior-save-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, ".study-transition");
  await fs.mkdir(folder, { mode: 0o700 });
  const request = path.join(folder, "stop." + process.pid);
  const token = "a".repeat(48);
  const receipt = path.join(folder, token + "." + process.pid);
  const db = { local: new LocalStore(path.join(root, "db.json")) };
  const save = db.local.save.bind(db.local);
  assert.equal(transition.canConfirmSaves(db), true);
  db.local.save = async () => { throw Error("fixture failure"); };
  await assert.rejects(db.local.write(s => { s.failed = true; }), /fixture failure/);
  db.local.save = save;
  await db.local.write(s => { s.saved = true; });
  assert.equal(db.local.lastSaveFailed, false);
  assert.equal(db.local.saveFailures, 1);
  assert.equal(transition.canConfirmSaves(db), false);
  assert.equal(transition.canConfirmSaves({ local: {} }), false);
  assert.equal(transition.canConfirmSaves({ dynamo: {} }), true);
  // An ordinary shutdown has no challenge. Do not turn it into a restart loop.
  await transition.acknowledgeStop(root, db);
  await fs.writeFile(request, token, { mode: 0o600 });
  await assert.rejects(transition.acknowledgeStop(root, db), /save history/);
  await assert.rejects(transition.acknowledgeStop(root), /save history/);
  await assert.rejects(fs.stat(receipt), { code: "ENOENT" });
  await transition.acknowledgeStop(root, healthyDb);
  assert.equal(await fs.readFile(receipt, "utf8"), "drained-v1");
});
