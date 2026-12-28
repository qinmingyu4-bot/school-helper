"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {createHash, randomUUID} = require("node:crypto");
const {ready, verifyBootstrap} = require("../scripts/verify-study-bootstrap");
const {backupRelease} = require("../scripts/release-backup");
const {settled} = require("../lib/study-transition");

function fixture() {
  const token = randomUUID()+":"+randomUUID(), id = "task_"+"1".repeat(40);
  const batch = {id:"b4",status:"running",token,attempts:1,leaseUntil:Date.now()-100};
  const job = {id,userId:"owner",status:"canceled",batches:[{id:"b1",status:"done"},batch]};
  const receipt = {id:"one",studyToken:token,operationId:id,userId:job.userId,source:"study",payer:"user",
    status:"calculated", amountMicros:50, startedAt:"2024-12-01T23:59:58Z", finishedAt:"2024-12-01T23:59:59Z"};
  const review = {...receipt,id:"two",status:"rejected",amountMicros:0,
    startedAt:"2024-12-02T00:00:01Z",finishedAt:"2024-12-02T00:00:02Z"};
  const state = {users:{},courses:{},documents:{},messages:{},studyJobs:{[id]:job},studySlots:{0:{token,expiresAt:0}},
    aiCosts:{"2024-12-01":{one:receipt},"2024-12-02":{two:review}}};
  return {state,batch,job,token,receipt,review};
}
test("legacy cancellation with matching final receipts across days stays byte-for-byte intact", () => {
  const {state,token}=fixture();
  const before=structuredClone(state);
  assert.equal(ready(state),true);
  assert.equal(ready(state,[token]),false);
  assert.deepEqual(state,before);
});

for(const [reason,edit] of Object.entries({
  "job active":({job})=>job.status="running",
  "completed parent":({job})=>job.status="completed",
  "interrupted":({job})=>job.interruptions=["unresolved"],
  "lease active":({batch})=>batch.leaseUntil=Date.now()+100000,
  "missing lease":({batch})=>delete batch.leaseUntil,
  "unknown batch":({batch})=>batch.status="other",
  "missing token":({batch})=>delete batch.token,
  "duplicate token":({job,batch})=>job.batches.push({...batch,id:"b5"}),
  "no dispatch":({batch})=>batch.attempts=0,
  "slot active":({state})=>state.studySlots[0].expiresAt=Date.now()+20000,
  "slot only expired":({state})=>state.studySlots[0].expiresAt=1,
  "slot missing":({state})=>delete state.studySlots,
  "pending cost":({review})=>review.status="pending",
  "unknown cost":({review})=>review.status="unknown",
  "invalid cost":({receipt})=>receipt.amountMicros=null,
  "rejected with nonzero cost":({review})=>review.amountMicros=1,
  "missing receipt time":({review})=>delete review.finishedAt,
  "other owner":({receipt})=>receipt.userId="another",
  "wrong job":({receipt})=>receipt.operationId="other",
  "wrong batch":({review})=>review.studyBatchId="b2",
  "missing cost token":({receipt})=>delete receipt.studyToken,
  "allowance held":({state,token})=>state.aiUsage={u:{periods:{p:{holds:{x:{studyToken:token}}}}}},
  "daily cost held":({state,job})=>state.aiCostControl={day:{holds:{x:{operationId:job.id}}}}
}))test("cutover remains blocked for "+reason,()=>{
  const f=fixture();
  edit(f);
  assert.equal(ready(f.state),false);
  assert.equal(ready(f.state,[f.token]),false);
});

test("a canceled task without a running child still blocks on an unknown receipt",()=>{
  const {state,batch,review}=fixture();
  batch.status="canceled";delete batch.token;
  review.status="unknown";review.amountMicros=null;
  assert.equal(settled(state),false);
  assert.equal(ready(state),false);
});

test("no-call evidence must be private and bound to the exact snapshot, claims and releases",async t=>{
  const {state,token}=fixture();
  delete state.aiCosts;
  assert.equal(ready(state),false);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"study-cancel-check-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,"app"),directory=path.join(dir,"snapshot"),record=path.join(dir,"review.json");
  const db=path.join(root,"db.json"),previousCommit="a".repeat(40),targetCommit="b".repeat(40);
  await fs.mkdir(root);
  const bytes=JSON.stringify(state);
  await fs.writeFile(db,bytes);
  await backupRelease({root,directory,env:{LOCAL_DB_FILE:"db.json"},previousCommit,targetCommit});
  const check=()=>verifyBootstrap(db,directory,previousCommit,targetCommit,record);
  const review={databaseSha256:createHash("sha256").update(bytes).digest("hex"),previousCommit,targetCommit,verifiedNoProviderCall:[token]};
  await assert.rejects(verifyBootstrap(db,directory,previousCommit,targetCommit),/Incomplete/);
  await fs.writeFile(record,JSON.stringify(review),{mode:0o600});
  await check();
  await fs.chmod(record,0o644);await assert.rejects(check(),/Private/);await fs.chmod(record,0o600);
  for(const mismatch of [{previousCommit:targetCommit},{targetCommit:previousCommit},{databaseSha256:"0".repeat(64)},
      {verifiedNoProviderCall:["another"]},{verifiedNoProviderCall:[token,token]},{verifiedNoProviderCall:[]}]){
    await fs.writeFile(record,JSON.stringify({...review,...mismatch}));
    await assert.rejects(check(),/Review mismatch|Incomplete/);
  }
  assert.equal(await fs.readFile(db,"utf8"),bytes);
});
