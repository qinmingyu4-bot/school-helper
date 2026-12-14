'use strict';
// Read a copied local database only. Parent supplies trusted checkout, fixed timestamp,
// and an isolated, read-only tree. Never load server.js, .env, or manifest.databaseFile.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const hash = () => createHash('sha256');
const digest = hash();
const mix = (...values) => digest.update(JSON.stringify(values)).update('\n');
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const nonneg = n => Number.isSafeInteger(n) && n >= 0;
const validId = x => typeof x === 'string' && x.length > 0;
const counts = {users:0,courses:0,messages:0,documents:0,notes:0,office:0,creative:0,
  billing:0,usage:0,attachments:0,materials:0,materialFiles:0,pdfs:0,originals:0,
  blankNotes:0,annotations:0,collaborative:0,creativeFiles:0,referenceFiles:0,
  directMessages:0,directAttachments:0,storage:0,conversations:0,paidActive:0,grants:0};
const issues = Object.create(null);
function check(ok, name) { if (!ok) issues[name] = (issues[name] || 0) + 1; return !!ok; }
function guard(ok) { if (!ok) throw new Error(); }
async function safely(name, work) { try { return await work(); } catch { check(false, name); } }
function regular(p) {
  const st = fs.lstatSync(p);
  guard(st.isFile() && st.nlink === 1);
}
function inspectTree(p,depth=0) {
  const st = fs.lstatSync(p, {throwIfNoEntry:false});
  if (!st && depth===0) return;
  guard(st && !st.isSymbolicLink() && depth<=8);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p)) inspectTree(path.join(p,name),depth+1);
  } else regular(p);
}
async function diskHash(p) {
  const h = hash();
  for await (const chunk of fs.createReadStream(p)) h.update(chunk);
  return h.digest('hex');
}
async function main() {
  const [root, stamp] = process.argv.slice(2);
  const file = process.env.LOCAL_DB_FILE;
  guard(path.isAbsolute(root) && path.isAbsolute(file) && !path.basename(file).startsWith('.'));
  guard(!process.env.STUDYBRIDGE_DB || process.env.STUDYBRIDGE_DB === 'local');
  const at = Number(stamp);
  guard(nonneg(at) && Number.isFinite(new Date(at).getTime()));
  const dir = path.dirname(file);
  guard(fs.lstatSync(dir).isDirectory());
  regular(file);
  for (const name of ['material-files','creative-files']) inspectTree(path.join(dir,name));
  const initial = await diskHash(file);
  mix('SB-02:local',at,initial);
  const lib = name => require(path.join(root,'lib',name+'.js'));
  const db = new (lib('database').StudyBridgeDatabase)();
  guard(db.mode==='local' && !db.dynamo && db.local.file===path.resolve(file));
  const blocked = () => { throw new Error(); };
  db.local.write = db.local.save = blocked;
  const state = await db.local.load();
  for (const k of ['users','courses','messages','documents']) guard(Object.hasOwn(state,k) && object(state[k]));
  const {general} = require(path.join(root,'public','chat-spaces.js'));
  const {DEFAULT_ID} = require(path.join(root,'public','course-conversations.js'));
  const notes = lib('course-notes').create(db);
  const {passEnd} = lib('billing-passes');
  const {membershipTier} = lib('membership');
  const {createAiUsage} = lib('ai-usage');
  const {quota} = lib('coadmin-plus');
  const storage = lib('storage-quota').createStorageQuota({db,now:()=>at});
  const office = lib('office-service').createOfficeService(db);
  const rows = name => {
    const table=state[name]??{};
    if (!check(object(table),'tableShape')) return [];
    return Object.entries(table);
  };
  const user = u => validId(u) && Object.hasOwn(state.users,u) && state.users[u]?.id===u;
  const owns = (u,c) => user(u) && validId(c) && (c===general.id ||
    (Object.hasOwn(state.courses,c) && state.courses[c]?.userId===u));
  const seen = new Set();
  async function material(u,c,id) {
    const key = [u,c,id].join('#');
    const row = state.materials?.[key];
    guard(validId(id) && row && row.userId===u && row.courseId===c && row.id===id);
    const value = await db.readMaterial(u,c,id);
    guard(value!=null);
    // readMaterial checks every external material's byte count and SHA-256.
    // Inline material payloads are covered by the database byte digest.
    seen.add(key);
    return value;
  }
  const entitlement = async u => {
    const b = await db.getBilling(u,'alipay-live');
    const end = b?.entitlementExpiresAt;
    return b?.mode==='alipay-live' && nonneg(end) && end>at ? new Date(end).toISOString() : null;
  };
  // Production status() may perform ledger maintenance. Run it on a disposable
  // in-memory clone with no writable store, no network, and a fixed clock.
  const ai = createAiUsage({
    db:{getAiUsage:u=>db.getAiUsage(u),changeAiUsage:async(u,mutate)=>mutate(structuredClone(await db.getAiUsage(u)))},
    getUser:u=>db.getUser(u),entitlement,now:()=>at,isUnlimited:u=>u.role==='co-admin',request:blocked
  });
  for (const [u,record] of rows('users')) {
    counts.users++;
    if (!check(user(u) && await db.getUser(u)===record,'userOwner')) continue;
    await safely('membershipRead',async()=>{
      const b = await db.getBilling(u,'alipay-live');
      if (b?.mode==='alipay-live' && Array.isArray(b.passOrders))
        check((b.entitlementExpiresAt??0)===passEnd(b.passOrders),'membershipEnd');
      const paidMembershipExpiresAt=await entitlement(u);
      if (paidMembershipExpiresAt) counts.paidActive++;
      const effective={...record,paidMembershipExpiresAt};
      const {quota:q}=await storage.current(effective);
      check(q.tier===membershipTier(effective,at) && nonneg(q.limitBytes) && nonneg(q.usedBytes) &&
        nonneg(q.extraBytes) && q.remainingBytes===Math.max(0,q.limitBytes-q.usedBytes),'storageQuota');
      mix('membership',u,paidMembershipExpiresAt,q);
      counts.storage++;
    });
    await safely('usageRead',async()=>{
      const ledger=await db.getAiUsage(u);
      if (ledger) {
        counts.usage++;
        check(nonneg(ledger.anchor) && object(ledger.periods),'usageLedger');
        for (const p of Object.values(ledger.periods||{})) {
          check(nonneg(p.used) && nonneg(p.estimated??0) && object(p.holds),'usagePeriod');
          for (const h of Object.values(p.holds||{})) check(nonneg(h.amount) && nonneg(h.until),'usageHold');
        }
      }
      const result=await ai.status(u);
      check(Number.isFinite(result.usedUsd) && Number.isFinite(result.pendingUsd) &&
        (result.unlimited || Number.isFinite(result.remainingUsd) && result.remainingUsd>=0),'usageStatus');
      mix('usage',result);
    });
    if (record.role==='co-admin' || Object.hasOwn(state.coAdminPlus||{},u)) await safely('grantRead',async()=>{
      const q=await quota(db,u,Object.values(state.invites||{}),new Date(at));
      check(nonneg(q.remaining) && q.remaining<=q.limit,'grants');
      mix('grants',u,q); counts.grants++;
    });
  }
  for (const [name,mode] of [['alipayLive','alipay-live'],['alipayTest','alipay-test'],['billing','test']]) {
    for (const [u,b] of rows(name)) {
      counts.billing++;
      check(user(u) && object(b) && await db.getBilling(u,mode)===b,'billingOwner');
    }
  }
  for (const name of ['aiUsage','uploadStorage','coAdminPlus']) for (const [u] of rows(name)) check(user(u),'quotaOwner');
  for (const [id,r] of rows('courses')) {
    counts.courses++;
    check(r?.id===id && user(r.userId) && await db.getCourse(r.userId,id)===r,'courseOwner');
  }
  for (const [,r] of rows('conversations')) {
    if (r?.deletedAt) continue;
    counts.conversations++;
    check(owns(r?.userId,r?.courseId) && await db.getConversation(r.userId,r.courseId,r.id)===r,'conversationOwner');
  }
  const groups=new Map();
  for (const [id,m] of rows('messages')) {
    counts.messages++;
    if (!check(m?.id===id && owns(m.userId,m.courseId),'messageOwner')) continue;
    const key=JSON.stringify([m.userId,m.courseId]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(m);
    if (m.attachmentRef) await safely('chatAttachment',async()=>{
      const files=await material(m.userId,m.courseId,m.attachmentRef);
      guard(Array.isArray(files) && files.length && files.every(object));
      counts.attachments+=files.length;
      if (m.attachments?.length) check(m.attachments.length===files.length,'chatAttachmentCount');
    });
  }
  for (const [key,list] of groups) await safely('messagesRead',async()=>{
    const [u,c]=JSON.parse(key);
    const retrieved=await db.listMessages(u,c,Infinity);
    const expected=new Set(list);
    for (const m of retrieved) check(expected.delete(m),'messageUnexpected');
    check(!expected.size,'messageMissing');
    for (const id of new Set(list.map(m=>m.conversationId||DEFAULT_ID))) {
      const conv=await db.getConversation(u,c,id);
      check(conv?.userId===u && conv?.courseId===c && conv?.id===id,'messageConversation');
    }
    for (const m of retrieved) mix('message',m.id,m.conversationId||DEFAULT_ID,m.createdAt);
  });
  for (const [id,m] of rows('directMessages')) {
    counts.directMessages++;
    const chat=state.classmates?.[m?.chatId];
    check(m?.id===id && user(m.senderId) && chat?.userIds?.includes(m.senderId) &&
      await db.getDirectMessage(m.chatId,id)===m,'directOwner');
    if (m?.attachmentRef) {
      check(Array.isArray(m.attachments) && m.attachments.length,'directMetadata');
      for (let i=0;i<(m.attachments?.length||0);i++) await safely('directAttachment',async()=>{
        const a=await db.readDirectMessageAttachment(m.chatId,m,i);
        guard(a?.base64 && Buffer.byteLength(a.base64,'base64')===a.size);
        counts.directAttachments++;
      });
    }
  }
  for (const [id,d] of rows('documents')) {
    counts.documents++;
    const u=d?.userId,c=d?.courseId;
    if (!check(d?.id===id && owns(u,c) && await db.getDocumentHeader(u,c,id)===d,'documentOwner')) continue;
    const content=await db.readDocumentContent(u,c,id);
    check(content?.id===id && content.text===d.text,'documentContent');
    const part=type=>material(u,c,'DOCFILE#'+id+'#'+type);
    if (d.blankNote) counts.blankNotes++;
    if (d.hasSourcePdf || d.originalIsPdf) await safely('pdf',async()=>{
      const src=await part('PDF');
      const pos=src.dataUrl.indexOf(',');
      guard(pos>0 && pos<256 && src.dataUrl.slice(0,pos).includes('base64'));
      guard(Buffer.from(src.dataUrl.slice(pos+1,pos+1400),'base64').includes('%PDF-'));
      counts.pdfs++;
    });
    else if (d.figureCount) await safely('figures',async()=>{
      const src=await part('FIGURES');
      guard(Array.isArray(src.figures) && src.figures.length);
    });
    if (d.originalFileName && !d.originalIsPdf) await safely('noteOriginal',async()=>{
      const src=await part('ORIGINAL');
      guard(typeof src.data==='string' && Buffer.byteLength(src.data,'base64')>0);
      counts.originals++;
    });
  }
  for (const [,r] of rows('courseNotes')) {
    counts.notes++;
    await safely('noteRead',async()=>{
      const {userId:u,courseId:c,documentId:id,page}=r;
      const d=await db.getDocumentHeader(u,c,id);
      guard(owns(u,c) && d && (d.blankNote || d.hasSourcePdf));
      guard(Number.isInteger(page) && page>=1 && page<=(d.sourcePageCount||10000));
      const entry=await notes.read(u,c,id,page);
      guard(entry===r && nonneg(entry.version) && Array.isArray(entry.items));
      counts.annotations+=entry.items.length;
      mix('note',id,page,entry.version,entry.items.length);
    });
  }
  for (const [id,r] of rows('officeProjects')) {
    if (r?.deletedAt) continue;
    counts.office++;
    if (r?.collaborative) counts.collaborative++;
    await safely('officeRead',async()=>{
      guard(r.id===id && user(r.userId) && validId(r.materialId));
      guard(await db.getOfficeProject(r.userId,id)===r);
      const item=await office.get(r.userId,id);
      guard(item.id===id && item.kind===r.kind && item.version===r.version && object(item.model));
      guard(['docs','sheets','slides'].includes(item.kind));
      if (r.collaborative) guard(item.ownerId===r.userId);
      mix('office',id,r.kind,item.version);
    });
  }
  for (const [id,j] of rows('creativeJobs')) {
    if (!check(j?.id===id && user(j.userId) && await db.getCreativeJob(j.userId,id)===j,'creativeOwner')) continue;
    if (j.status!=='ready') continue;
    counts.creative++;
    check(Array.isArray(j.files) && j.files.length,'creativeEmpty');
    for (const field of ['files','referenceFiles']) {
      if (!check(Array.isArray(j[field]??[]),'creativeMetadata')) continue;
      for (const f of j[field]||[]) await safely(field==='files'?'creativeFile':'referenceFile',async()=>{
        guard(validId(f.id));
        const bytes=await db.readCreativeFile(j.userId,id,f.id);
        guard(Buffer.isBuffer(bytes) && bytes.length>0 && (f.size==null || bytes.length===f.size));
        mix('creative',field,id,f.id,hash().update(bytes).digest('hex'));
        counts[field==='files'?'creativeFiles':'referenceFiles']++;
      });
    }
  }
  for (const [key,r] of rows('materials')) {
    counts.materials++;
    await safely('materialRead',async()=>{
      guard(validId(r.id) && validId(r.userId) && validId(r.courseId));
      guard(key===[r.userId,r.courseId,r.id].join('#'));
      if (r.userId!=='_classmates') guard(user(r.userId));
      if (r.file) counts.materialFiles++;
      if (!r.file && r.id.startsWith('FILENUM#') && object(r.starts)) return;
      if (!seen.has(key)) await material(r.userId,r.courseId,r.id);
    });
  }
  guard(await diskHash(file)===initial);
  mix('result',counts,issues);
  process.stdout.write(JSON.stringify({counts,digest:digest.digest('hex'),issues})+'\n');
}
main().catch(()=>{process.exitCode=2;});
