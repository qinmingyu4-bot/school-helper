const {createHash,randomUUID} = require("node:crypto");
const {setImmediate:turn,setTimeout:wait} = require("node:timers/promises");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
class Reason extends Error {}
const check = (ok, key) => { if (!ok) throw new Reason(key); };
const values = (o, key) => { if (o===undefined) return []; check(o && typeof o==="object" && !Array.isArray(o),key); return Object.values(o); };
// Only unchanged, already terminal unknowns from the observation baseline
// are outside this incident window. Never exempt a hold or a pending row.
function visitCosts(state, visit) {
  values(state.aiCosts,"cost-days");
  for (const [day,rows] of Object.entries(state.aiCosts || {})) {
    check(rows,"cost-day"); values(rows,"cost-day");
    for (const [id,row] of Object.entries(rows)) {
      check(row && typeof row==="object" && !Array.isArray(row),"cost-row");
      visit(row,()=>digest(JSON.stringify([day,id,row])));
    }
  }
}
function existingUnknowns(state) {
  const known=new Set();
  visitCosts(state,(row,key)=>{if(row.status==="unknown") known.add(key());});
  return known;
}
function backlog(state,known=new Set()) {
  check(state && typeof state==="object" && !Array.isArray(state),"invalid-state");
  const outstanding = {};
  function add(k) { outstanding[k]=(outstanding[k]||0)+1; }
  for (const j of values(state.studyJobs,"study")) {
    if (!["completed","partial","needs_input","canceled","failed"].includes(j.status)) add("study");
    if (j.interruptions!==undefined) {
      check(Array.isArray(j.interruptions),"study-interruptions");
      if (j.interruptions.length) add("studyRecovery");
    }
  }
  for (const j of values(state.studySlots,"slots")) if (j.expiresAt!==0) add("studyLease");
  for (const j of values(state.creativeJobs,"creative")) {
    if (!["ready","failed","canceled"].includes(j.status)) add("creative");
    const refund=j.allowanceRefund;
    if (j.status==="failed" && (refund!=null || j.allowanceVersion===1 ||
        j.error==="服务重启中断了生成，请重新提交。")) {
      if (refund?.status!=="refunded" || ![refund.refunded,refund.released].every(n=>Number.isFinite(n)&&n>=0)) add("creativeRefund");
    }
  }
  // The old service writes the acceptance material before persisting its job.
  // A missing or mismatched job cannot be classified as "no work".
  for(const item of values(state.materials,"materials")) {
    if (typeof item?.id!=="string" || !item.id.startsWith("STUDYACCEPT#")) continue;
    const [,id,fp,...extra]=item.id.split("#");
    const job=Object.hasOwn(state.studyJobs||{},id)?state.studyJobs[id]:null;
    if (!id || !fp || extra.length || !item.userId || !item.courseId || !job || job.id!==id ||
        job.acceptRef!==item.id || job.userId!==item.userId || job.courseId!==item.courseId) add("studyAccept");
  }
  for (const j of values(state.feedbackIssues,"feedback")) if (!["sent","failed","unconfigured"].includes(j.mail?.state)) add("feedback");
  for (const j of values(state.mailboxes,"mail")) {
    if (j.lease || j.leaseUntil) add("mailLease");
    if (j.queue!==undefined) check(Array.isArray(j.queue),"mail-queue");
    if (j.active && j.analysisEnabled && (j.queue?.length || j.more)) add("mailQueue");
  }
  // Both services keep their old token on release. Never infer release from expiry.
  function held(row) {return row.leaseUntil!==undefined ? row.leaseUntil!==0 : Boolean(row.lease);}
  for (const row of values(state.calendarRefresh,"calendar")) if (held(row)) add("calendarLease");
  values(state.aiCostControl,"cost-control");
  for (const [key,row] of Object.entries(state.aiCostControl || {})) {
    check(row && typeof row==="object" && !Array.isArray(row),"cost-control-row");
    if (key.startsWith("guard:") || row.holds!==undefined) {
      check(row.holds,"guard-holds");
      for (const _ of values(row.holds,"guard-holds")) add("guardHold");
    }
    if (held(row)) add("costLease");
  }
  visitCosts(state,(row,key)=>{
    if (row.status==="pending") add("costPending");
    else if (row.status==="unknown") {if(!known.has(key())) add("costUnresolved");}
    else if (!["calculated","rejected"].includes(row.status)) add("costState");
  });
  for (const u of values(state.aiUsage,"usage")) {
    check(u.periods,"usage");
    for (const p of values(u.periods,"periods")) {
      check(p.holds,"holds");
      for (const _ of values(p.holds,"holds")) add("hold");
    }
  }
  for (const j of values(state.pushDevices,"push")) if (held(j)) add("pushLease");
  return outstanding;
}
const state=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
let pending=backlog(state,existingUnknowns(state));
const users=values(state.users,'users');
check(users.length===2 && users.map(x=>x.role).sort().join()==='admin,co-admin','users');
process.stdout.write(JSON.stringify({pending,checkedUsers:users.length}));
