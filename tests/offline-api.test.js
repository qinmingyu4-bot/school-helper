"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { Readable } = require("node:stream");
const { randomUUID } = require("node:crypto");

// Keep the real session, router, error handling and local store. Stop before
// startup so these checks cannot start workers, listen or contact a provider.
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"sb-route-"));
  const previous = process.env;
  process.env = { HOME:root, TMPDIR:root, NODE_ENV:"test", STUDYBRIDGE_DB:"local",
    LOCAL_DB_FILE:path.join(root,"data.json"), LOCAL_DB_BACKUP_DISABLED:"true",
    ADMIN_EMAILS:"owner@example.test", SESSION_SECRET:randomUUID(), APP_BASE_URL:"http://localhost" };
  t.after(async () => { process.env=previous; await fs.rm(root,{recursive:true,force:true}); });
  const deny = () => { throw Error("Unexpected network operation"); };
  t.mock.method(global,"fetch",deny);
  t.mock.method(require("node:net").Socket.prototype,"connect",deny);
  t.mock.method(require("node:net").Server.prototype,"listen",deny);
  const entry = require.resolve("../server");
  const source = await fs.readFile(entry,"utf8");
  const stop = source.indexOf("staticAssets.prepare().then(");
  assert.ok(stop > source.indexOf("async function routeApi("));
  const load = compileFunction(source.slice(0,stop)+"\nreturn { routeApi, handleRequest, db };",
    ["require","__dirname"],{filename:entry});
  const { hashToken, SESSION_COOKIE } = require("../lib/security");
  const {routeApi,handleRequest,db} = load(createRequire(entry),root);
  const cookies = {};
  for (const id of ["alice","bob","owner","helper"]) {
    const token = randomUUID();
    await db.createUser({id,email:id+"@example.test",name:id,role:id==="helper"?"co-admin":"student"});
    await db.createSession({tokenHash:hashToken(token),userId:id,expiresAt:Date.now()+60000});
    cookies[id] = SESSION_COOKIE+"="+token;
  }
  async function call(url, actor, method="GET", body, headers={}) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req,{url,method,socket:{remoteAddress:"127.0.0.1"},
      headers:{host:"localhost",cookie:cookies[actor] || "","content-type":"application/json",...headers}});
    const result = {headers:{}};
    const res = {
      setHeader(key,value){ result.headers[key.toLowerCase()] = value; },
      writeHead(status,values){ result.status=status; Object.assign(result.headers,values); },
      end(text){ result.data=Buffer.isBuffer(text) ? text : JSON.parse(text); }
    };
    await handleRequest(res,()=>routeApi(req,res));
    return result;
  }
  return {call,db};
}

test("grade reads and adjacent saves preserve ownership, legacy output, status and privacy", async t=>{
  const {call,db} = await fixture(t);
  const path="/api/grade-planner", course=path+"/math";
  assert.equal((await call(path)).status,401);
  const empty = await call(path,"bob");
  assert.deepEqual(empty.data.courses,[]);
  assert.match(empty.headers["cache-control"],/private.*no-store/);
  await db.createCourse({id:"math",name:"Math",userId:"alice"});
  const read = await call(path+"?userId=bob","alice");
  assert.equal(read.data.userId,"alice");
  assert.equal(read.data.courses[0].version,0);
  assert.equal((await call(path,"bob")).data.courses.length,0);
  for (const name of ["locations","materials"]) {
    assert.equal((await call(course+"/"+name,"alice")).status,200);
    assert.equal((await call(course+"/"+name,"bob")).status,404);
  }
  const save={version:0,categories:[]};
  const token={"x-csrf-token":read.data.csrfToken};
  const other={"x-csrf-token":empty.data.csrfToken};
  assert.equal((await call(course,"alice","PUT",save)).status,403);
  assert.equal((await call(course,"alice","PUT",save,other)).status,403);
  assert.equal((await call(course,"alice","PUT",save,{...token,origin:"https://other.test"})).status,403);
  assert.equal((await call(course,"bob","PUT",save,other)).status,404);
  assert.equal((await call(course,"alice","PUT",save,token)).data.plan.version,1);
  assert.equal((await call(course,"alice","PUT",{...save,source:"changed"},token)).status,409);
  assert.equal((await call(path,"alice")).data.courses[0].version,1);
  db.listCourses=async()=>{throw Error("private error");};
  const error=await call(path,"alice");
  assert.equal(error.status,500);
  assert.doesNotMatch(error.data.error,/private/);
});

test("grade routing rejects a malformed course escape as client input",async t=>{
  const {call}=await fixture(t);
  assert.equal((await call("/api/grade-planner/%ZZ/materials","alice")).status,400);
});

test("a local grade overview reads many plans together and rejects a misfiled record",async t=>{
  const {db}=await fixture(t);
  const grades=require("../lib/grade-planner-service").createGradePlanner({db});
  for (let i=0;i<12;i++) await db.createCourse({id:"c"+i,name:"Math",userId:"alice"});
  const read=t.mock.method(db.local,"read");
  assert.equal((await grades.read("alice")).courses.length,12);
  assert.equal(read.mock.callCount(),2);
  await db.local.write(state=>{
    state.gradePlans={ [JSON.stringify(["alice","c2"])]:{userId:"bob",courseId:"c2",version:1,categories:[]} };
  });
  await assert.rejects(grades.read("alice"),{statusCode:409});
  await assert.rejects(db.saveGradePlan("alice","c2",{version:1,categories:[]}),{statusCode:409});
});

test("grade recognition retains ownership checks and cancels work on disconnection",async t=>{
  const {call,db} = await fixture(t);
  await db.createCourse({id:"math",name:"Math",userId:"alice"});
  const route="/api/grade-planner", csrf=(await call(route,"alice")).data.csrfToken;
  for (const action of ["recognize","extract-materials"]) {
    const url=route+"/math/"+action;
    assert.equal((await call(url,"alice","POST",{})).status,403);
    assert.equal((await call(url,"bob","POST",{},{"x-csrf-token":csrf})).status,403);
    let runs=0;
    const operation=async (user,course,body,signal)=>{
      runs++;
      assert.deepEqual([user,course,body],["alice","math",{version:1}]);
      assert.equal(signal.aborted,true);
      return {review:true};
    };
    const handle=require("../lib/grade-planner-api").createGradeApi({
      grades:action==="recognize"?{recognize:operation}:{extractMaterials:operation},
      db,aiUsage:{run:(user,run)=>{assert.equal(user,"alice");return run();}},
      hashToken:()=>csrf,readJson:async (_req,limit)=>{
        assert.equal(limit,action==="recognize"?12*1024*1024:16000);
        return {version:1};
      },sendJson:(_res,status,data)=>({status,data})
    });
    const response=await handle({method:"POST",headers:{"x-csrf-token":csrf}},
      {on:(event,close)=>{assert.equal(event,"close"); close();}},url,{user:{id:"alice"}});
    assert.equal(response.status,200);
    assert.equal(runs,1);
  }
});

test("message, file and task reads share the same conversation checks, including deleted and misfiled records",async t=>{
  const {db,call}=await fixture(t);
  await db.createCourse({id:"math",name:"Math",userId:"alice"});
  const key = require("../public/course-conversations").key("alice","math","default");
  for (const resource of ["messages","file-library","study-jobs"]) {
    const url="/api/courses/math/"+resource;
    assert.equal((await call(url)).status,401);
    assert.equal((await call(url,"bob")).status,404);
    assert.equal((await call(url+"?conversationId=missing","alice")).status,404);
    const result = await call(url,"alice");
    assert.equal(result.status,200);
    assert.match(result.headers["cache-control"],/no-store/);
  }
  for (const change of [{userId:"bob"},{courseId:"other"},{id:"other"},{deletedAt:"removed"}]) {
    await db.local.write(s=>{s.conversations={[key]:{id:"default",courseId:"math",userId:"alice",...change}};});
    for (const resource of ["messages","file-library","study-jobs"]) {
      assert.equal((await call("/api/courses/math/"+resource,"alice")).status,404);
    }
    assert.deepEqual(await db.listConversations("alice","math"),[]);
  }
});

test("Dynamo course, task and document projections exclude records stored under the wrong owner",async t=>{
  const {db}=await fixture(t);
  const foreign={userId:"bob",courseId:"math",id:"id",conversationId:"default"};
  db.dynamo={ get:async()=>foreign,query:async()=>[foreign] };
  assert.equal(await db.getCourse("alice","math"),null);
  assert.deepEqual(await db.listCourses("alice"),[]);
  assert.deepEqual(await db.listDocuments("alice","math"),[]);
  assert.equal(await db.getStudyJob("alice","math","id"),null);
  assert.deepEqual(await db.listStudyJobs("alice","math","default"),[]);
  assert.equal(await db.getConversation("alice","math","id"),null);
  assert.deepEqual(await db.listConversations("alice","math"),[]);
});

test("local calendar scans documents once, preserving course order, archived items and ownership",async t=>{
  const {db,call}=await fixture(t);
  const courses=["a","b","hidden","sample"];
  await db.local.write(s=>{
    for (const [index,id] of courses.entries()) {
      s.courses[id]={id,name:id,userId:"alice",updatedAt:String(index),
        ...(id==="sample"?{sampleDocumentIds:["example"]}:id==="hidden"?{archivedAt:"then"}:{})};
      for (const n of [1,2]) {
        s.documents[id+n]={id:id+n,courseId:id,userId:"alice",type:"Schedule",createdAt:String(n),
          text:JSON.stringify({title:id+n,startsAt:"2026-06-02T00:00:00Z"})};
      }
    }
    s.documents.other={...s.documents.a1,id:"other",userId:"bob"};
  });
  const reads = t.mock.method(db,"listDocuments");
  const result=await call("/api/schedule/items","alice");
  assert.deepEqual(result.data.courses.map(c=>c.id),["b","a"]);
  assert.deepEqual(result.data.items.map(d=>d.id),["hidden2","hidden1","b2","b1","a2","a1"]);
  assert.equal(reads.mock.callCount(),0);
  assert.deepEqual((await call("/api/schedule/items","bob")).data.items,[]);
});

test("creator writes reject stale actor identifiers before mutation and retain older same-origin requests",async t=>{
  const {call}=await fixture(t);
  const route="/api/admin/invites";
  for (const [url,method] of [[route,"POST"],[route+"/missing","PATCH"],[route+"/missing","DELETE"],
    ["/api/admin/password-resets/missing","POST"]]) {
    assert.equal((await call(url,"helper",method,{actorId:"owner"})).status,403);
    assert.equal((await call(url,"owner",method,{actorId:"other"})).status,409);
    assert.equal((await call(url,"owner",method,{actorId:"owner"},{origin:"https://other.test"})).status,403);
  }
  assert.equal((await call(route,"owner")).data.invites.length,0);
  const old=await call(route,"owner","POST",{label:"legacy"});
  assert.equal(old.status,201);
  const url=route+"/"+old.data.invite.id;
  assert.equal((await call(url,"owner","PATCH",{active:false})).status,200);
  assert.equal((await call(url,"owner","DELETE")).status,200);
});

test("course PDF endpoints report missing originals without hiding storage failures", async t => {
  const { db, call } = await fixture(t);
  await db.createCourse({ userId:"alice", id:"math", name:"Math" });
  await db.createDocument({ id:"notes", userId:"alice", courseId:"math", title:"Lesson",
    hasSourcePdf:true, originalFileName:"Lesson.pdf", originalIsPdf:true, text:"metadata only" });
  await db.setCourseArchived("alice", "math", true);
  const material = t.mock.method(db, "readMaterial", async () => null);
  for (const path of ["history?documentId=notes", "note-source/notes", "note-original/notes"]) {
    const route = "/api/courses/math/" + path;
    assert.equal((await call(route,"bob")).status,404);
    const bytes = Buffer.from("%PDF-1.7\nsynthetic original");
    material.mock.mockImplementation(async () => ({ dataUrl:"data:application/pdf;base64," + bytes.toString("base64") }));
    const file = await call(route,"alice");
    assert.equal(file.status,200);
    assert.deepEqual(file.data,bytes);
    for (const read of [
      async () => null,
      async () => ({}),
      async () => { throw Object.assign(new Error("path omitted"), { materialIssue:"missing" }); }
    ]) {
      material.mock.mockImplementation(read);
      assert.equal((await call(route,"alice")).status,404, path);
    }
    for (const reason of ["corrupt", "database"]) {
      material.mock.mockImplementation(async () => { throw Object.assign(new Error("storage detail"), { materialIssue:reason }); });
      const result = await call(route,"alice");
      assert.equal(result.status,500, path);
      assert.doesNotMatch(JSON.stringify(result.data), /storage detail/);
    }
  }
});

test("schedule and dictation routes keep authentication, input limits and method boundaries", async t => {
  const {call} = await fixture(t);
  for (const path of ["schedule/parse-text", "schedule/calendar", "schedule/transcribe", "study/transcribe", "schedule/extract"]) {
    const url = "/api/" + path;
    assert.equal((await call(url, null, "POST", {})).status, 401, path);
    assert.equal((await call(url, "alice")).status, 404, path);
    assert.equal((await call(url, "alice", "POST", {})).status, 400, path);
  }
  const text = "/api/schedule/parse-text";
  assert.equal((await call(text, "alice", "POST", {text:"Review at 3 pm"})).status, 503);
  assert.equal((await call(text, "alice", "POST", {text:"x".repeat(32768)})).status, 413);
  assert.equal((await call("/api/schedule/items", null)).status, 401);
});

const { createCreativeService } = require("../lib/creative-service");
const { memoryDynamo } = require("./helpers/community-dynamo");
const manual = (call, email="alice@example.test") => call("/api/auth/request-manual-reset", null, "POST", { email });

test("overview counts each user's records in one local read without leaking other accounts", async t => {
  const {call,db} = await fixture(t);
  for (let i=0;i<12;i++) await db.createUser({id:"extra"+i,email:"extra"+i+"@example.test",role:"student"});
  await db.createCourse({ id:"one", userId:"alice", name:"one" });
  await db.createDocument({ userId:"alice", id:"lesson", courseId:"one", text:"x" });
  await db.local.write(state => { state.messages.m = { id:"m", userId:"bob", text:"general" }; });
  const stats = t.mock.method(db, "getUserStats");
  const reads = t.mock.method(db.local, "read");
  const overview = () => call("/api/admin/overview","owner");
  const reply = await overview();
  assert.equal(reply.status,200);
  assert.equal(reply.data.users.length,16);
  assert.deepEqual(reply.data.users.find(u=>u.id==="alice").stats,{courses:1, documents:1, messages:0});
  assert.deepEqual(reply.data.users.find(u=>u.id==="bob").stats,{courses:0, documents:0, messages:1});
  const first = reads.mock.callCount();
  for (let i=0;i<16;i++) await db.createUser({id:"more"+i,email:"more"+i+"@example.test",role:"student"});
  reads.mock.resetCalls();
  const next = await overview();
  assert.equal(next.data.users.length,32);
  assert.equal(first,reads.mock.callCount());
  assert.equal(stats.mock.callCount(),0);
});

test("simultaneous manual recovery requests create a single pending record and preserve the generic reply", async t => {
  const {call,db} = await fixture(t);
  const guest = await manual(call,"unknown@example.test");
  assert.equal(guest.status,200);
  const saves = t.mock.method(db.local, "save");
  const replies = await Promise.all(Array.from({length:6},()=>manual(call)));
  replies.forEach(reply => assert.deepEqual(reply.data,guest.data));
  const records = await db.listInvites();
  assert.equal(records.length,1);
  assert.equal(saves.mock.callCount(),1);
});

test("failed recovery acknowledgement cannot change password or revoke sessions before successful retry", async t => {
  const {db,call} = await fixture(t);
  const before = await db.getUser("alice");
  await manual(call);
  const [record] = await db.listInvites();
  const complete=()=>call("/api/admin/password-resets/"+record.id,"owner","POST",{actorId:"owner"});
  const save = db.local.save.bind(db.local);
  const writes = t.mock.method(db.local, "save", async state => {
    if (state.invites[record.id]?.status==="completed") throw Error("synthetic write fault");
    return save(state);
  });
  const rejected = await complete();
  assert.equal(rejected.status,500);
  assert.equal(rejected.data.temporaryPassword,undefined);
  assert.equal((await db.listInvites())[0].status,"pending");
  const after = await db.getUser("alice");
  assert.equal(after.passwordVersion, before.passwordVersion);
  assert.ok(after.passwordHash === before.passwordHash);
  writes.mock.restore();
  assert.equal((await complete()).status,200);
  assert.equal((await call("/api/me","alice")).status,401);
  assert.equal(Number((await db.getUser("alice")).passwordVersion),1);
  assert.equal((await complete()).status,400);
});

test("inactive legacy reset is not reused or processed", async t => {
  const {db,call}=await fixture(t);
  const user=await db.getUser("alice");
  await db.createInvite({kind:"passwordReset",id:"old",code:"OLD",active:false,userId:user.id,email:user.email});
  const route="/api/admin/password-resets/old";
  assert.equal((await call(route,"owner","POST",{})).status,400);
  await manual(call);
  assert.equal((await db.listInvites()).length,2);
});

test("manual reset rejects a record whose user id and email identify different accounts", async t => {
  const {db,call}=await fixture(t);
  const user=await db.getUser("bob");
  await db.createInvite({kind:"passwordReset",id:"wrong",code:"BAD",userId:user.id,email:"alice@example.test"});
  const route="/api/admin/password-resets/wrong";
  assert.equal((await call(route,"owner","POST",{})).status,409);
  assert.equal((await db.getUser("bob")).passwordVersion, user.passwordVersion);
});

test("creative completed jobs skip redundant reads but restart recovery rechecks mutable work", async t => {
  const {db}=await fixture(t);
  const record={status:"ready",userId:"alice",files:[],createdAt:"2026-01-01",allowanceVersion:1};
  for (let i=0;i<16;i++) await db.saveCreativeJob({...record,id:"item"+i});
  await db.saveCreativeJob({...record,status:"generating",id:"stale"});
  const refunds=t.mock.fn(async job=>({id:job.id}));
  const reads=t.mock.method(db,"getCreativeJob");
  const service=createCreativeService({db,refund:refunds});
  const page=await service.list("alice");
  assert.equal(page.length,17);
  assert.equal(page.find(row=>row.id==="stale").status,"failed");
  assert.equal(refunds.mock.callCount(),1);
  assert.equal((await service.list("alice")).length,17);
  assert.equal(refunds.mock.callCount(),1);
  assert.equal(reads.mock.callCount(),1);
});

test("creative service rejects wrong-owner and wrong-key rows before reading files or applying refunds",async t => {
  const {db}=await cloudFixture(t);
  const refund=t.mock.fn(async () => ({id:"never"}));
  const service=createCreativeService({db,refund});
  const record={userId:"alice",id:"item",status:"failed",allowanceVersion:1,files:[],createdAt:"2026-01-01"};
  for (const field of [{userId:"bob"},{id:"other"}]) {
    await db.dynamo.put("USER#alice","CREATIVE#item","creativeJob",{...record,...field});
    const job=await service.get("alice","item");
    assert.deepEqual(await service.list("alice"),[]);
    assert.equal(job,null);
    await assert.rejects(service.remove("alice","item"),{statusCode:404});
    assert.equal(refund.mock.callCount(),0);
  }
});

test("creative cancel with a trailing file id is not interpreted as a valid action",async t => {
  const {db,call}=await fixture(t);
  await db.saveCreativeJob({id:"example",userId:"alice",status:"ready",files:[],createdAt:"2026-01-01"});
  assert.equal((await call("/api/creative/example/cancel/extra","alice","POST",{})).status,404);
  assert.equal((await call("/api/creative/example/cancel","alice","POST",{})).status,200);
});

async function cloudFixture(t) {
  const data = await fixture(t);
  const db = data.db;
  const local = await db.local.read(state=>({users:Object.values(state.users),sessions:Object.values(state.sessions)}));
  const {store} = memoryDynamo();
  const call = store.call;
  store.call = (op, args) => call(op, ["Scan","Query"].includes(op) && !args.Limit ? {...args,Limit:100} : args);
  for(const user of local.users) {
    await store.put("USER#"+user.id,"PROFILE","user",user);
    await store.put("EMAIL#"+user.email,"USER","userEmail",{userId:user.id});
  }
  for(const session of local.sessions) await store.put("SESSION#"+session.tokenHash,"META","session",session);
  db.dynamo=store;
  return data;
}
test("DynamoDB duplicate recovery requests converge; concurrent valid completions change the password once",async t => {
  const {db,call}=await cloudFixture(t);
  const replies=await Promise.all(Array.from({length:6},()=>manual(call)));
  assert.deepEqual(replies.map(r=>r.status),Array(6).fill(200));
  const records=await db.listInvites();
  assert.equal(records.length,1);
  const route="/api/admin/password-resets/"+records[0].id;
  assert.equal((await call(route,"helper","POST",{})).status,403);
  assert.equal((await call(route,"owner","POST",{actorId:"alice"})).status,409);
  assert.equal((await call(route,"owner","POST",{},{"sec-fetch-site":"cross-site"})).status,403);
  const finish=()=>call(route,"owner","POST",{});
  const done=await Promise.all([finish(),finish()]);
  assert.equal(done.filter(r=>r.status===200).length,1);
  assert.equal(done.filter(r=>r.status===409||r.status===400).length,1);
  assert.equal((await db.getUser("alice")).passwordVersion,1);
  assert.equal((await db.listInvites())[0].status,"completed");
  await manual(call);
  const history=await db.listInvites();
  assert.equal(history.length,2);
  assert.equal(history.filter(row=>row.status==="pending").length,1);
});

test("DynamoDB recovery failure cannot invalidate sessions or partially settle the request",async t => {
  const {db,call}=await cloudFixture(t);
  await manual(call);
  const [record]=await db.listInvites();
  const route="/api/admin/password-resets/"+record.id;
  const complete=()=>call(route,"owner","POST",{});
  const put = db.dynamo.transactPut.bind(db.dynamo);
  const writes = t.mock.method(db.dynamo,"transactPut",async rows=>{
    if(rows.some(row=>row.data?.status==="completed"))throw Error("test failure");
    return put(rows);
  });
  const rejected = await complete();
  assert.equal(rejected.status,500);
  assert.equal(rejected.data.temporaryPassword,undefined);
  assert.equal((await db.listInvites())[0].status,"pending");
  assert.equal(Number((await db.getUser("alice")).passwordVersion||0),0);
  writes.mock.restore();
  assert.equal((await complete()).status,200);
  assert.equal((await call("/api/me","alice")).status,401);
  assert.equal((await db.getUser("alice")).passwordVersion,1);
  assert.equal((await db.listInvites())[0].status,"completed");
});

test("a mismatched index cannot attach recovery to another account", async t => {
  const {db,call}=await fixture(t);
  await db.local.write(state=>{state.emailIndex["alice@example.test"]="bob";});
  const generic=await manual(call,"unknown@example.test");
  const reply=await manual(call);
  assert.equal(reply.status,200);
  assert.deepEqual(reply.data,generic.data);
  assert.equal((await db.listInvites()).length,0);
});

test("mismatched profile cannot authenticate a session for another account", async t => {
  const {db,call}=await fixture(t);
  await db.local.write(state=>{state.users.alice={...state.users.owner};});
  assert.equal((await call("/api/admin/overview","alice")).status,401);
});

test("concurrent creative status, listing and recovery retain the first refund receipt", async t => {
  const {db}=await fixture(t);
  const item={id:"job",userId:"alice",status:"generating",allowanceVersion:1,createdAt:"2026-01-01",files:[]};
  await db.saveCreativeJob(item);
  let count=0;
  const service=createCreativeService({db, refund:async () => {
    const amount=++count===1 ? 18 : 0;
    await new Promise(resolve=>setImmediate(resolve));
    return {status:"refunded",refunded:amount};
  }});
  await Promise.all([service.list("alice"),service.reconcile("alice"),service.get("alice","job")]);
  const result=await db.getCreativeJob("alice","job");
  assert.equal(count,1);
  assert.equal(result.allowanceRefund?.refunded,18);
});

test("receipt failures release creative recovery and allow the next read to retry", async t => {
  const {db}=await fixture(t);
  await db.saveCreativeJob({id:"job",userId:"alice",status:"failed",allowanceVersion:1,createdAt:"2026-01-01",files:[]});
  let attempts=0;
  const service=createCreativeService({db,refund:async () => {if(++attempts===1)throw Error("temporary failure");return {status:"refunded"};}});
  await assert.rejects(service.list("alice"), /temporary failure/);
  assert.equal((await service.get("alice","job")).allowanceRefund.status,"refunded");
  assert.equal(attempts,2);
});

test("creative reconciliation ignores foreign service rows even before an adapter refresh", async t => {
  const row={id:"item",userId:"bob",status:"failed",allowanceVersion:1,createdAt:"2026-01-01",files:[]};
  const refund=t.mock.fn(async () => ({status:"refunded",refunded:11}));
  const db={getCreativeJob:async () => row,listCreativeJobs:async () => [row],saveCreativeJob:t.mock.fn(async () => {})};
  const service=createCreativeService({db,refund});
  assert.equal(await service.get("alice","item"),null);
  assert.deepEqual(await service.list("alice"),[]);
  await service.reconcile("alice");
  assert.equal(refund.mock.callCount(),0);
  assert.equal(db.saveCreativeJob.mock.callCount(),0);
});

test("a misplaced session record must not grant the wrong actor and old sparse sessions stay usable",async t => {
  const {db,call}=await fixture(t);
  await db.local.write(state=>{
    const find=userId=>Object.values(state.sessions).find(row=>row.userId===userId);
    state.sessions[find("alice").tokenHash]={...find("owner")};
    delete find("bob").tokenHash;
  });
  assert.equal((await call("/api/me","bob")).status,200);
  assert.equal((await call("/api/admin/overview","alice")).status,401);
});

for (const [name, prepare] of [["local", fixture], ["DynamoDB", cloudFixture]]) {
  test(name + " manual recovery cannot replace a password changed after the request", async t => {
    const { db, call } = await prepare(t);
    await manual(call);
    const [old] = await db.listInvites();
    const account = await db.getUser("alice");
    await db.updatePassword(account.id, account.passwordHash, "changed-by-owner");
    const complete = request => call("/api/admin/password-resets/" + request.id, "owner", "POST", {});
    const stale = await complete(old);
    assert.equal(stale.status, 409);
    assert.equal(stale.data.temporaryPassword, undefined);
    assert.equal((await db.getUser("alice")).passwordHash, "changed-by-owner");
    await manual(call);
    const requests = await db.listInvites();
    assert.equal(requests.length, 2);
    const next = requests.find(row => row.id !== old.id);
    assert.equal(next.passwordVersion, 1);
    const completed = await complete(next);
    assert.equal(completed.status, 200);
    assert.equal(completed.data.resetRequest.passwordVersion, undefined);
    assert.equal((await db.getUser("alice")).passwordVersion, 2);
  });

  test(name + " pending recovery stays with the original account when its email is reassigned", async t => {
    const { db, call } = await prepare(t);
    await manual(call);
    const [old] = await db.listInvites();
    const replacement = { id: "other", name: "other", email: "alice@example.test" };
    if (db.dynamo) {
      await db.dynamo.put("USER#other", "PROFILE", "user", replacement);
      await db.dynamo.put("EMAIL#" + replacement.email, "USER", "userEmail", { userId: "other" });
    } else {
      await db.local.write(state => {
        state.users.other = replacement;
        state.emailIndex[replacement.email] = "other";
      });
    }
    const result = await call("/api/admin/password-resets/" + old.id, "owner", "POST", {});
    assert.equal(result.status, 409);
    assert.equal((await db.getUser("other")).passwordHash, undefined);
    await manual(call);
    assert.equal((await db.listInvites()).find(row => row.id !== old.id).userId, "other");
  });

  test(name + " legacy manual recovery without a stored version or user ID still resolves by email", async t => {
    const { db, call } = await prepare(t);
    await db.createInvite({ id:"legacy", code:"OLD", kind:"passwordReset", email:"alice@example.test" });
    const result = await call("/api/admin/password-resets/legacy", "owner", "POST", {});
    assert.equal(result.status,200);
    assert.equal((await db.getUser("alice")).passwordVersion,1);
  });
}

test("missing, malformed and expired session deadlines cannot grant access", async t => {
  const { db, call } = await fixture(t);
  await db.local.write(state => {
    const sessions = Object.values(state.sessions);
    delete sessions.find(s => s.userId === "alice").expiresAt;
    sessions.find(s => s.userId === "owner").expiresAt = "invalid";
    sessions.find(s => s.userId === "helper").expiresAt = Date.now() - 1;
  });
  for (const actor of ["owner", "alice", "helper"]) {
    assert.equal((await call("/api/me", actor)).status, 401);
  }
  assert.equal((await call("/api/me", "bob")).status, 200);
});

test("community school aliases do not turn a school named All into the aggregate feed", async t => {
  const { call, db } = await fixture(t);
  const school = "/api/community/school";
  assert.equal((await call(school, "bob")).status, 400);
  await db.updateUser("alice", { profile: { school: "All" } }, { mergeProfile: true });
  const global = await call("/api/community/posts", "bob", "POST", { content: "Only in the aggregate feed" });
  const globalId = global.data.post.id;
  const created = await call(school + "/posts", "alice", "POST", { content: "Legacy: All", anonymous: true });
  const id = created.data.post.id;
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.post.channels.map(row => row.key), ["all", "school:all"]);
  const legacy = await call(school, "alice");
  assert.equal(legacy.data.schoolKey, "all");
  const normal = await call("/api/community?channel=school", "alice");
  assert.deepEqual(normal.data.posts.map(p => p.id), [id]);
  const like = postId => call(school + "/posts/" + postId + "/like", "alice", "PATCH", { liked: false });
  const other = await like(globalId);
  assert.deepEqual([legacy.data.posts.map(p => p.id), other.status], [[id], 404]);
  assert.equal((await db.getCommunityPost(globalId)).likeCount, 0);
  assert.equal((await like(id)).data.post.likedByMe, true);
  assert.equal((await like(id)).data.post.likedByMe, false);
});

test("community malformed reply and notice encodings are client errors and never mutate state", async t => {
  const { call, db } = await fixture(t);
  const { data: { post } } = await call("/api/community/posts", "alice", "POST", { content: "Discussion" });
  const replies = "/api/community/posts/" + post.id + "/replies";
  await call(replies, "bob", "POST", { content: "Visible reply" });
  const badReply = replies + "/%ff";
  const badNotice = "/api/community/notifications/%E0%A4/read";
  assert.equal((await call(badReply, null, "DELETE")).status, 401);
  assert.equal((await call(badNotice, null, "PATCH")).status, 401);
  const remove = await call(badReply, "bob", "DELETE");
  const read = await call(badNotice, "alice", "PATCH");
  assert.deepEqual([remove.status, read.status], [400, 400]);
  assert.equal((await db.listCommunityReplies(post.id)).replies.length, 1);
  assert.equal((await db.listCommunityNotifications("alice")).notifications[0].read, false);
});

test("community DynamoDB valid edit and reply use one protected post read each", async t => {
  const { call, db } = await cloudFixture(t);
  const { data: { post } } = await call("/api/community/posts", "alice", "POST", { content: "One post" });
  const url = "/api/community/posts/" + post.id;
  const get = t.mock.method(db.dynamo, "get");
  const counts = () => get.mock.calls.filter(({ arguments: [pk, sk] }) => pk === "COMMUNITY_POST#" + post.id && sk === "META").length;
  const edited = await call(url, "alice", "PATCH", { content: "New topic", editRevision: 0 });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.post.editRevision, 1);
  const editReads = counts();
  get.mock.resetCalls();
  const reply = await call(url + "/replies", "bob", "POST", { content: "My reply", anonymous: true });
  assert.equal(reply.status, 201);
  assert.equal(reply.data.reply.authorName, "匿名同学");
  assert.equal(reply.data.reply.mine, true);
  assert.deepEqual([editReads, counts()], [1, 1]);
  assert.equal((await call(url, "owner", "PATCH", {})).status, 403);
  assert.equal((await call(url, "alice", "PATCH", { topic: "Stale", editRevision: 0 })).status, 409);
  assert.equal((await call(url, "alice")).data.post.content, "New topic");
});

test("community DynamoDB conditional writes recheck likes and deletion after preflight", async t => {
  const { call, db } = await cloudFixture(t);
  const { data: { post } } = await call("/api/community/posts", "alice", "POST", { content: "Before editing" });
  const url = "/api/community/posts/" + post.id;
  const edit = db.editCommunityPost.bind(db);
  t.mock.method(db, "editCommunityPost", async (...args) => {
    await db.toggleCommunityPostLike("all", post.id, "bob", true);
    return edit(...args);
  });
  const edited = await call(url, "alice", "PATCH", { content: "After editing", editRevision: 0 });
  assert.equal(edited.data.post.likeCount, 1);
  assert.equal(edited.data.post.editRevision, 1);
  const create = db.createCommunityReply.bind(db);
  t.mock.method(db, "createCommunityReply", async (...args) => {
    await db.deleteCommunityPost(post.id, "alice");
    return create(...args);
  });
  assert.equal((await call(url + "/replies", "bob", "POST", { content: "Too late" })).status, 404);
  assert.deepEqual((await db.listCommunityReplies(post.id)).replies, []);
  assert.deepEqual((await db.listCommunityNotifications("alice")).notifications, []);
});

test("feedback receipt replay and limit checks survive an unavailable usage log", async t => {
  const { call, db } = await fixture(t);
  const body = { userId: "alice", clientId: randomUUID(), requestId: randomUUID(), note: "Original note" };
  const send = data => call("/api/feedback", "alice", "POST", data);
  const reads = t.mock.method(db, "listUsageDays");
  const initial = await send(body);
  assert.equal(initial.status, 201);
  for (let i = 0; i < 4; i++) {
    assert.equal((await send({ ...body, clientId: randomUUID(), requestId: "" })).status, 201);
  }
  reads.mock.mockImplementation(async () => { throw new Error("No analytics"); });
  const replay = await send(body);
  const capped = await send({ ...body, clientId: randomUUID() });
  assert.deepEqual([replay.status, capped.status, reads.mock.callCount()], [201, 429, 1]);
  assert.equal(replay.data.id, initial.data.id);
  assert.equal((await call("/api/admin/feedback", "owner")).data.issues.length, 5);
});

test("feedback must not attach an unrelated account or misplaced day from the usage log", async t => {
  const { call, db } = await fixture(t);
  const requestId = randomUUID();
  const errors = [{ id: requestId, at: new Date().toISOString(), code: "HTTP-502" }];
  const lookup = t.mock.method(db, "listUsageDays", async days => [
    { day: days[0], userId: "bob", errors }, { day: "2010-01-01", userId: "alice", errors }
  ]);
  const submit = async () => {
    const sent = await call("/api/feedback", "alice", "POST", { clientId: randomUUID(), userId: "alice", note: "Help", requestId });
    assert.equal(sent.status, 201);
    const result = await call("/api/admin/feedback/" + encodeURIComponent(sent.data.id), "owner");
    assert.equal(result.status, 200);
    return result.data.issue;
  };
  const unrelated = await submit();
  assert.equal(unrelated.code, "MANUAL");
  assert.equal(unrelated.diagnostics.requestId, "");
  lookup.mock.mockImplementation(async days => [
    { day: days[0], userId: "alice" }, { day: days[1], userId: "alice", errors: [null, ...errors] }
  ]);
  const matched = await submit();
  assert.equal(matched.code, "HTTP-502");
  assert.equal(matched.diagnostics.requestId, requestId);
});

test("feedback rejects explicit cross-site writes without Origin while keeping legacy same-site clients", async t => {
  const { call } = await fixture(t);
  const origin = { "sec-fetch-site": "cross-site" };
  const body = { clientId: randomUUID(), userId: "alice", note: "Question" };
  assert.equal((await call("/api/feedback", "alice", "POST", body, origin)).status, 403);
  const result = await call("/api/feedback", "alice", "POST", body);
  assert.equal(result.status, 201);
  const url = "/api/admin/feedback/" + encodeURIComponent(result.data.id);
  const resolve = { actorId: "owner", action: "resolve" };
  assert.equal((await call(url, "owner", "PATCH", resolve, origin)).status, 403);
  assert.equal((await call(url, "helper", "PATCH", resolve)).status, 403);
  assert.equal((await call(url, "owner", "PATCH", { ...resolve, actorId: "alice" })).status, 409);
  assert.equal((await call(url, "owner")).data.issue.status, "new");
  assert.equal((await call(url, "owner", "PATCH", resolve)).data.issue.status, "resolved");
});

test("community explicit school-only posts remain outside the global feed and its likes", async t => {
  async function verify({ call }) {
    const post = await call("/api/community/posts", "alice", "POST", {
      channels: [{ type: "school", value: "All" }], content: "Only selected school"
    });
    const url = "/api/community/posts/" + post.data.post.id + "/like";
    const feed = await call("/api/community", "bob");
    const globalLike = await call(url, "bob", "PATCH", { liked: true });
    assert.deepEqual([feed.data.posts.length, globalLike.status], [0, 404]);
    const scoped = await call(url + "?channel=school&value=All", "bob", "PATCH", { liked: true });
    assert.equal(scoped.data.post.likeCount, 1);
  }

  await t.test("local", async sub => verify(await fixture(sub)));
  await t.test("DynamoDB", async sub => verify(await cloudFixture(sub)));
});

test("community discussion keeps anonymous and owner boundaries across edits, notices and moderation", async t => {
  async function verify({ call, db }) {
    const api = "/api/community";
    const publish = body => call(api + "/posts", "alice", "POST", body);
    assert.equal((await call(api + "/posts", null, "POST", {})).status, 401);
    assert.equal((await call(api + "/posts/missing/replies/", "alice", "GET")).status, 404);
    const result = await publish({ channel: "major", channelValue: "Math", anonymous: true, content: "First question" });
    assert.equal(result.status, 201);
    assert.deepEqual(result.data.post.channels.map(channel => channel.key), ["major:math", "all"]);
    assert.equal(result.data.post.authorName, "匿名同学");
    const id = result.data.post.id;
    const url = api + "/posts/" + id;
    const update = { channels: [{ type: "major", value: "Physics" }], content: "Revised question", editRevision: 0 };
    assert.equal((await call(url, "owner", "PATCH", update)).status, 403);
    assert.equal((await call(url, "alice", "PATCH", update)).data.post.editRevision, 1);
    assert.equal((await call(url, "alice", "PATCH", update)).status, 409);
    if (!db.dynamo) db.local.state = null;
    const feed = await call(api + "?channel=major&value=PHYSICS&search=revised", "bob");
    assert.deepEqual(feed.data.posts.map(post => [post.id, post.mine, post.authorName]), [[id, false, "匿名同学"]]);
    assert.deepEqual((await call(api, "bob")).data.posts, []);
    const replies = url + "/replies";
    const created = await call(replies, "bob", "POST", { anonymous: true, content: "Reply" });
    assert.equal(created.status, 201);
    assert.equal((await call(replies, "alice")).data.replies[0].mine, false);
    const notices = actor => call(api + "/notifications", actor);
    assert.deepEqual((await notices("bob")).data.notifications, []);
    const [notice] = (await notices("alice")).data.notifications;
    assert.equal(notice.authorName, "匿名同学");
    assert.equal(notice.content, "Reply");
    const read = api + "/notifications/" + encodeURIComponent(notice.id) + "/read";
    assert.equal((await call(read, "helper", "PATCH")).status, 404);
    assert.equal((await call(read, "alice", "PATCH")).status, 200);
    assert.equal((await notices("alice")).data.notifications[0].read, true);
    const remove = replies + "/" + encodeURIComponent(created.data.reply.id);
    assert.equal((await call(remove, "helper", "DELETE")).status, 403);
    assert.equal((await call(remove, "owner", "DELETE")).status, 200);
    assert.deepEqual((await notices("alice")).data.notifications, []);
    assert.equal((await call(url, "helper", "DELETE")).status, 403);
    assert.equal((await call(url, "owner", "DELETE")).status, 200);
    assert.equal((await call(replies, "bob", "POST", { content: "Late" })).status, 404);
    assert.equal((await call(url, "alice")).status, 404);
  }
  await t.test("local", async sub => verify(await fixture(sub)));
  await t.test("DynamoDB", async sub => verify(await cloudFixture(sub)));
});

for (const [backend, prepare] of [["local", fixture], ["dynamo", cloudFixture]]) {
  test(backend + " admin usage detail excludes mismatched activity, credentials and diagnostic rows", async t => {
    const { db, call } = await prepare(t);
    const day = new Date().toISOString().slice(0, 10);
    const row = { day, userId: "bob", active: true, steps: [], features: {}, modes: {}, completed: 3,
      errors: [{ id: "foreign", at: day, code: "HTTP-500", feature: "study" }] };
    const activity = { userId: "bob", lastSeenAt: day + "T03:04:05Z" };
    if (db.dynamo) {
      await db.dynamo.put("USAGE#" + day, "alice", "usageDay", row);
      await db.dynamo.put("USER#alice", "ACTIVITY", "userActivity", activity);
    } else {
      await db.local.write(state => {
        state.usageDays = { [day]: { alice: row } };
        state.userActivity = { alice: activity };
      });
    }
    const uri = "/api/admin/users/alice/usage";
    assert.equal((await call(uri, null)).status, 401);
    assert.equal((await call(uri, "helper")).status, 403);
    assert.equal((await call(uri + "?days=90", "owner")).status, 400);
    const { data, status } = await call(uri, "owner");
    assert.equal(status, 200);
    assert.equal(data.user.name, "alice");
    assert.equal(data.user.lastSeenAt, null);
    assert.deepEqual(data.errors, []);
    assert.equal(data.completed, 0);
    assert.doesNotMatch(JSON.stringify(data), /foreign|bob|passwordHash|@example/);
    assert.equal((await call("/api/admin/usage", "owner")).data.completed, 0);
    assert.equal((await call(uri + "/extra", "owner")).status, 404);
  });
}

test("admin report read paths use one local analytics snapshot alongside independent ledgers", async t => {
  const { db, call } = await fixture(t);
  const uri = "/api/admin/users/alice/usage";
  await call(uri, "owner");
  const reads = t.mock.method(db.local, "read");
  const count = async path => {
    const start = reads.mock.callCount();
    assert.equal((await call(path, "owner")).status, 200);
    return reads.mock.callCount() - start;
  };
  const session = await count("/api/admin/feedback") - 1;
  const overview = await count("/api/admin/usage") - session;
  const detail = await count(uri) - session;
  console.log("Local usage reads after auth", { overview, detail });
  assert.equal(overview, 1);
  // Analytics + independent membership entitlement + AI ledger.
  assert.equal(detail, 3);
});

test("admin storage status counts outstanding cleanup without exposing jobs or sorting all users",async t=>{
  const {call,db}=await fixture(t);
  const job={id:"private-filename",userId:"alice",status:"ready",files:[]};
  await db.saveCreativeJob(job);
  const block=t.mock.method(fs,"rm",async()=>{throw Error("temporary I/O");});
  try { await assert.rejects(db.deleteCreativeJob("alice",job.id),/temporary I\/O/); }
  finally { block.mock.restore(); }
  const listing=t.mock.method(db,"listUsers");
  const path="/api/admin/system-status";
  for(const role of [null,"alice","helper"]) assert.equal((await call(path,role)).status,role?403:401);
  const first=await call(path,"owner");
  assert.equal(first.data.database.pendingFileCleanups,1);
  assert.equal(first.data.database.userCount,4);
  assert.doesNotMatch(JSON.stringify(first.data),/private-filename/);
  await db.resumeFileCleanup();
  assert.equal((await call(path,"owner")).data.database.pendingFileCleanups,0);
  assert.equal(listing.mock.callCount(),0);
});
