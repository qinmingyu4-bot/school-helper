"use strict";
const { validate, paperTypes, paperPattern, paperLineWidth } = require("../shared/workspace").courseNotesModel;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const isNoteSource = doc => Boolean(doc?.blankNote || doc?.hasSourcePdf);
const blankPdfBytes = new Map();
async function blankPdf(orientation, count = 1, type = 'plain') {
  const landscape=orientation==='landscape', key=landscape+':'+type;
  const {PDFDocument, PageSizes, rgb, LineCapStyle}=require('pdf-lib');
  if (!blankPdfBytes.has(key)) {
    const pdf=await PDFDocument.create();
    const page=pdf.addPage(landscape ? [...PageSizes.A4].reverse() : PageSizes.A4);
    const pattern=paperPattern(type,page.getWidth(),page.getHeight());
    if(pattern) page.drawSvgPath(pattern,{x:0,y:page.getHeight(),borderWidth:paperLineWidth(type),
      borderColor:rgb(.76,.79,.82),borderLineCap:type==='dotted'?LineCapStyle.Round:LineCapStyle.Butt});
    blankPdfBytes.set(key,Buffer.from(await pdf.save()));
  }
  if(count===1)return blankPdfBytes.get(key);
  const pdf=await PDFDocument.create();
  const size=landscape ? [...PageSizes.A4].reverse() : PageSizes.A4;
  // Embed a patterned sheet once so a long dot-grid notebook stays compact.
  const [background]=type==='plain' ? [] : await pdf.embedPdf(blankPdfBytes.get(key),[0]);
  for(let i=0;i<count;i++) {
    const page=pdf.addPage(size);
    if(background)page.drawPage(background);
  }
  return Buffer.from(await pdf.save());
}
function create(db) {
  const key = (u,c,d,p) => `COURSE#${c}#NOTES#${d}#${p}`;
  async function read(u,c,d,p) {
    return (db.dynamo ? await db.dynamo.get(`USER#${u}`, key(u,c,d,p), {consistent:true}) : await db.local.read(s => s.courseNotes?.[`${u}#${key(u,c,d,p)}`])) || {version:0,items:[]};
  }
  // Deleting a course hides its parent first. A document can remain until
  // cleanup finishes, so its presence alone cannot authorize another save.
  function source(course, doc, u, c, d) {
    if (course?.id !== c || course.userId !== u || !isNoteSource(doc) ||
        doc.id !== d || doc.userId !== u || doc.courseId !== c) throw fail(404, 'Note source not found.');
    return doc;
  }
  async function cloudSource(u, c, d) {
    const pk = 'USER#' + u, sk = 'COURSE#' + c;
    const [course, doc] = await Promise.all([
      db.dynamo.get(pk, sk, { consistent: true }),
      db.dynamo.get(pk, sk + '#DOC#' + d, { consistent: true })
    ]);
    return { doc: source(course, doc, u, c, d), courseCheck: { pk, sk, expectedData: course, checkOnly: true } };
  }
  async function save(u,c,d,p,body) {
    const items = validate(body);
    const prepare = (previous, doc) => {
      const count = doc.sourcePageCount || (doc.blankNote ? 1 : 10000);
      if (!Number.isInteger(p) || p < 1 || p > count) throw fail(400, 'Invalid page.');
      if ((previous?.version || 0) !== body.version) throw fail(409, 'This page changed on another device. Your draft is preserved.');
      return {version:body.version+1,items,updatedAt:new Date().toISOString(),kind:"courseNotes",userId:u,courseId:c,documentId:d,page:p,sk:key(u,c,d,p)};
    };
    if (!db.dynamo) return db.local.write(s => {
      const doc = source(s.courses[c], s.documents[d], u, c, d);
      s.courseNotes ||= {};
      const k = `${u}#${key(u,c,d,p)}`;
      return s.courseNotes[k] = prepare(s.courseNotes[k], doc);
    }, { batch: true, tables: ["courses", "documents", "courseNotes"] });
    const pk = `USER#${u}`, sk = key(u,c,d,p);
    const [previous, { doc, courseCheck }] = await Promise.all([
      db.dynamo.get(pk, sk, { consistent: true }), cloudSource(u, c, d)
    ]);
    const result = prepare(previous, doc);
    try { await db.dynamo.transactPut([
      {pk,sk,type:'courseNotes',data:result,...(previous ? {expectedData:previous} : {createOnly:true})},
      {pk,sk:`COURSE#${c}#DOC#${d}`,type:'document',data:doc,expectedData:doc,checkOnly:true},
      courseCheck
    ]); } catch(e) { if (['TransactionCanceledException','ConditionalCheckFailedException','TransactionConflictException'].includes(e.code)) throw fail(409,'This page changed on another device. Your draft is preserved.'); throw e; }
    return result;
  }
  async function updateBlank(u,c,d,change) {
    const next=doc=>{
      if (!doc.blankNote) throw fail(404,'Blank notebook not found.');
      return change(doc);
    };
    if (!db.dynamo) return db.local.write(state => {
      const updated=next(source(state.courses[c],state.documents[d],u,c,d)); state.documents[d]=updated; return updated;
    }, { batch: true, tables: ["courses", "documents"] });
    const pk='USER#'+u, sk='COURSE#'+c+'#DOC#'+d;
    const { doc: previous, courseCheck } = await cloudSource(u, c, d);
    const updated = next(previous);
    try {await db.dynamo.transactPut([{pk,sk,type:'document',data:updated,expectedData:previous},courseCheck]);}
    catch(e) {if (['TransactionCanceledException','ConditionalCheckFailedException','TransactionConflictException'].includes(e.code)) throw fail(409,'Notebook changed. Reopen it and try again.'); throw e;}
    return updated;
  }
  async function appendPage(u,c,d,expected) {
    const updated=await updateBlank(u,c,d,doc=>{
      if ((doc.sourcePageCount || 1)!==expected) throw fail(409,'Notebook changed. Reopen it and try again.');
      if (expected>=250) throw fail(413,'This notebook is full.');
      return {...doc,sourcePageCount:expected+1};
    });
    return updated.sourcePageCount;
  }
  async function setTitle(u,c,d,value,expected) {
    const title=typeof value==='string' ? value.trim() : '';
    if(!title || title.length>160 || /[\x00-\x1f\x7f]/.test(title) || typeof expected!=='string') {
      throw fail(400,'Invalid notebook title.');
    }
    return updateBlank(u,c,d,doc=>{
      if(doc.title!==expected && doc.title!==title) throw fail(409,'Notebook title changed. Check the current title and try again.');
      return {...doc,title};
    });
  }
  async function setPaper(u,c,d,type,expected) {
    if(!paperTypes.includes(type) || !paperTypes.includes(expected)) throw fail(400,'Invalid paper template.');
    return updateBlank(u,c,d,doc=>{
      const current=doc.paperTemplate || 'plain';
      if(current!==expected && current!==type) throw fail(409,'Paper changed on another device. Reopen the notebook and try again.');
      return {...doc,paperTemplate:type};
    });
  }
  async function readAll(u,c,d) {
    const prefix = key(u,c,d,'');
    const rows = db.dynamo ? await db.dynamo.query(`USER#${u}`,prefix)
      : await db.local.read(s => Object.entries(s.courseNotes || {}).filter(([k]) => k.startsWith(`${u}#${prefix}`)).map(([,v])=>v));
    const pages = rows.map(({page,version,items})=>({page,version,items})).sort((a,b)=>a.page-b.page);
    if (Buffer.byteLength(JSON.stringify(pages)) > 16*1024*1024) throw fail(413,'Notes are too large to export together. Export individual pages instead.');
    return {pages};
  }
  return {read,save,readAll,appendPage,setPaper,setTitle};
}
module.exports = {create,validate,isNoteSource,blankPdf};
