"use strict";
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const {createRequire}=require("node:module"),{compileFunction}=require("node:vm"),{Readable}=require("node:stream");
let stage=0;
const output=x=>fs.writeFileSync(1,JSON.stringify(x));
process.on("uncaughtException",()=>{output({stage});process.exit(2)});
process.on("unhandledRejection",()=>{output({stage});process.exit(2)});
const denied=()=>{throw Error("offline")};
global.fetch=denied;
require("node:net").Socket.prototype.connect=denied;
require("node:net").Server.prototype.listen=denied;
console.log=console.warn=console.error=()=>{};
(async()=>{
 const work=process.cwd(),dir=path.join(work,"readonly"),file=path.join(dir,"database.json");
 const arm=process.argv[2];assert(["projection","recovery"].includes(arm));
 assert(!fs.existsSync("/var/lib/studybridge-beta/beta.json"));
 process.env={HOME:work,TMPDIR:work,NODE_ENV:"test",BETA_ROLE_ORIGIN:"https://authority.invalid",BETA_ROLE_KEY:crypto.randomBytes(32).toString("hex"),LOCAL_DB_FILE:file,LOCAL_DB_BACKUP_DISABLED:"true",STUDYBRIDGE_DB:"local",SESSION_SECRET:crypto.randomBytes(48).toString("hex"),APP_BASE_URL:"http://127.0.0.1:4361",STUDYBRIDGE_PRIVATE_BETA:"true",BETA_OWNER_EMAIL:"probe@example.test",ADMIN_EMAILS:"probe@example.test",MAILBOX_SYNC_DISABLED:"true",WEB_PUSH_WORKER_DISABLED:"true",BILLING_MODE:"disabled",ALIPAY_MODE:"disabled"};
 const entry=path.resolve(process.argv[3],"server.js");
 const use=createRequire(entry);
 stage=1;const raw=fs.readFileSync(file),s=JSON.parse(raw);
 const entries=await use("./lib/local-backup").verifyLive(file);
 stage=2;const coverage=await use("./lib/verify-beta-restore").verifyBetaRestore({state:s,db:raw,entries,source:dir},dir);
 stage=3;const code=fs.readFileSync(entry,"utf8"),end=code.indexOf("staticAssets.prepare().then(");
 assert(end>code.indexOf("async function routeApi("));
 const app=compileFunction(code.slice(0,end)+"\nreturn {db,routeApi,handleRequest};",["require","__dirname"],{filename:entry})(use,work);
 const db=app.db;
 assert(!db.dynamo); assert.equal(db.local.file,file);
 stage=4;
 const users=Object.keys(s.users);
 assert(users.length>0);
 let courseCount=0;
 for(const user of users){
   const found=await db.getUser(user);assert.equal(found?.id,user);
   for (const k of ["role","membershipTier","email","id"]) assert.equal(found[k],s.users[user][k]);
   const courses=await db.listCourses(user);assert(courses.every(c=>c.userId===user));
   courseCount+=courses.length;
 }
 assert.equal(courseCount,Object.keys(s.courses).length);
 stage=5;let msgCount=0;
 const lists=new Map();
 for(const m of Object.values(s.messages)){
   const key=JSON.stringify([m.userId,m.courseId]);
   if(!lists.has(key))lists.set(key,[]);
   lists.get(key).push(m);
 }
 for(const [key,rows] of lists){
   const [id,c]=JSON.parse(key);
   const records=await db.listMessages(id,c,rows.length+1);
   assert.deepEqual(records.map(m=>m.id).sort(),rows.map(m=>m.id).sort());
   assert(records.every(m=>m.userId===id&&m.courseId===c));
   msgCount+=records.length;
 }
 assert.equal(msgCount,Object.keys(s.messages).length);
 stage=6;
 const req=Object.assign(Readable.from([]),{method:"GET",url:"/api/courses",headers:{host:"127.0.0.1:4361"},socket:{remoteAddress:"127.0.0.1"}});
 let status;
 const res={setHeader(){},writeHead(v){status=v},end(){}};
 await app.handleRequest(res,()=>app.routeApi(req,res));
 assert([401,403].includes(status));
 stage=7;
 assert(raw.equals(fs.readFileSync(file)));
 assert.equal(await db.getUser("no-user-"+crypto.randomUUID()),null);
 output({stage,coverage,accountLookup:true,courses:true,messages:true,unauthenticated:status,unchanged:true});
 process.exit(0);
})()
