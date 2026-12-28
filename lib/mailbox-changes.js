'use strict';
const {createHash}=require('node:crypto');
const batch=require('./schedule-batch');
const version=doc=>createHash('sha256').update(JSON.stringify([doc.updatedAt,doc.text])).digest('hex');
const fail=(message)=>Object.assign(new Error(message),{statusCode:409});
// The client selects by document ID alone. Never guess between two courses.
function targets(courses, documents, userId) {
  const owned = new Set(courses.filter(c => c.userId === userId).map(c => c.id));
  const byId = new Map();
  for (const doc of documents) {
    if (doc.userId !== userId || !owned.has(doc.courseId) || !batch.isScheduleDocument(doc)) continue;
    byId.set(doc.id, byId.has(doc.id) ? null : doc);
  }
  return byId;
}

function candidateLookup(courses, documents, userId) {
  const normalized = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const byId = targets(courses, documents, userId);
  const choices = [];
  for (const event of batch.storedItems(courses, documents, userId)) {
    const doc = byId.get(event.docId);
    if (event.completedAt || doc?.type !== "Schedule") continue;
    const { docId, title, startsAt, endsAt, timeZone, course } = event;
    choices.push({ course: normalized(course), title: normalized(title),
      row: { docId, title, startsAt, endsAt, timeZone, course, version: version(doc) } });
  }
  return item => {
    const course = normalized(item.course), title = normalized(item.title);
    return choices.map(choice => ({ ...choice.row,
      score: (item.course && choice.course === course ? 5 : 0) + (choice.title.includes(title) ? 3 : 0)
    })).sort((a, b) => b.score - a.score || String(a.startsAt).localeCompare(String(b.startsAt))).slice(0, 100);
  };
}

function prepare(userId,items,courses,documents){
  const additions=items.filter(i=>!i.changeAction || i.changeAction==='add');
  const result=additions.length?batch.prepareBatch(userId,additions,courses,documents):{saved:0,duplicates:0,records:[],courses:[]};
  result.changed=[];result.deleted=[];result.originals=[];
  const changes = items.filter(item => item.changeAction && item.changeAction !== "add");
  if (!changes.length) return result;
  const used = new Set(), byId = targets(courses, documents, userId);
  for (const item of changes) {
    const doc = byId.get(item.targetId);
    if(!doc||doc.type!=='Schedule'||used.has(doc.id)||version(doc)!==item.targetVersion)throw fail('原日程已变化或不存在，请刷新邮件通知并重新核对。');
    used.add(doc.id);const old=JSON.parse(doc.text);if(old.completedAt)throw fail('原日程已经完成，请重新核对。');
    result.originals.push(doc);
    if(item.changeAction==='cancel'){result.deleted.push(doc);result.changed.push({action:'cancel',before:old,docId:doc.id});}
    else if(item.changeAction==='update'){
      const clean=batch.normalizeBatch({items:[item]})[0];
      const next={...old,...clean,course:old.course,mailboxUpdatedAt:new Date().toISOString()};
      result.records.push({...doc,title:`[SCHEDULE_ITEM] ${clean.title}`,text:JSON.stringify(next),updatedAt:new Date().toISOString()});
      result.changed.push({action:'update',before:old,after:next,docId:doc.id});
    }else throw fail('邮件变更操作无效。');
    result.saved++;
  }
  return result;
}
module.exports={version,candidateLookup,prepare};
