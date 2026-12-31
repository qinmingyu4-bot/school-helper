'use strict';
const { isStudyCourse } = require("./course-directory");
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Worker} = require('node:worker_threads');
const {resolve} = require('./course-material-routing');
const {courseFileBytes} = require("../shared/files").uploadLimits;
const {bytes:storedBytes} = require('./storage-quota');
const fail = (code,message) => Object.assign(new Error(message),{statusCode:code});
const trace = require('./request-trace');
// The import UUID is supplied by the client. Do not emit it even when well formed.
const traceKey = job => 'import_' + createHash('sha256').update(JSON.stringify([job.owner,job.id])).digest('hex').slice(0,40);
const importId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const conflict = () => fail(409,'导入编号与原文件不符，请重新选择文件。 / Import ID does not match the original file.');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ttl = 24*60*60*1000;
const mime = {pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'};

async function readUpload(stream, output) {
  const hash=createHash('sha256');
  let size=0;
  for await (const chunk of stream) {
    size+=chunk.length;
    if(size>courseFileBytes)throw fail(413,'Maximum file size: 50 MB.');
    hash.update(chunk);
    if(output)await output.writeFile(chunk);
  }
  if (!size) throw fail(400,'Empty file.');
  return {size,sourceDigest:hash.digest('hex')};
}

function preparePages(data) {
  return new Promise((ok,no)=>{
    const worker=new Worker(require.resolve('./note-import-pages'),{workerData:data});
    const timeout=setTimeout(()=>{void worker.terminate();no(Error('转换超时 / Conversion timed out.'));},120000);
    worker.once('message',result=>result.error?no(Error(result.error)):ok(result.text));
    worker.once('error',no);
    worker.once('exit',()=>{clearTimeout(timeout);no(Error('Conversion interrupted.'));});
  });
}

// The release service runs one Node process per environment. Store the queue
// next to its private state, outside the release directory on beta.
function createClassNoteImports({db,quota,root,socket,entitlement,afterFiling,prepare=preparePages,track=task=>task}) {
  const jobs=new Map(), receiving=new Map();
  let initialization, draining=false;
  const directory=id=>path.join(root,id);
  const file=(job,name)=>path.join(directory(job.id),name);
  const expired=job=>Date.now()-job.updated>ttl;
  const owned=(user,id)=>{
    const job=jobs.get(id);
    if (!job || job.owner!==user) throw fail(404,'Import not found.');
    return job;
  };
  const view=({id,name,state,courseId,reason,error})=>({id,name,state,courseId,reason,error});
  async function update(job,patch) {
    const next={...job,...patch,updated:Date.now()};
    const tmp=file(job,'status-'+randomUUID()+'.tmp');
    await fs.writeFile(tmp,JSON.stringify(next),{mode:0o600});
    const publish=()=>fs.rename(tmp,file(job,'status.json'));
    if(db.local?.journal) await db.local.journal.import(next,publish);
    else await publish();
    Object.assign(job,next);
  }
  async function remove(job) {
    const erase=()=>fs.rm(directory(job.id),{recursive:true,force:true});
    if(db.local?.journal) await db.local.journal.import({...job,state:'removed'},erase);
    else await erase();
    jobs.delete(job.id);
  }
  async function clearInputs(job) {
    await Promise.all(['source','pages.pdf','pages.json'].map(n=>fs.rm(file(job,n),{force:true})));
  }
  async function init() {
    await fs.mkdir(root,{recursive:true,mode:0o700});
    for (const id of await fs.readdir(root)) {
      if (!importId.test(id) || !(await fs.lstat(directory(id))).isDirectory()) continue;
      let job;
      try { job=JSON.parse(await fs.readFile(path.join(directory(id),'status.json'),'utf8')); }
      catch(e){if(e instanceof SyntaxError)continue;if(e.code!=='ENOENT') throw e;}
      // Never let metadata in one directory redirect cleanup to another job.
      if (job && job.id!==id) continue;
      if (!job || expired(job)) {await remove({id});continue;}
      if (job.state==='working') job.state='queued';
      if (job.state==='ready'||job.state==='failed') await clearInputs(job);
      jobs.set(id,job);
    }
    kick();
  }
  const start=()=>initialization ||= init().catch(e=>{initialization=null;throw e;});
  async function cleanup() {
    for(const job of jobs.values()) if(expired(job) && !['working','filing','queued'].includes(job.state) && !receiving.has(job.id)) await remove(job);
  }
  const cleaner=setInterval(()=>{if(initialization) void track(cleanup()).catch(()=>{});},60*60000);
  cleaner.unref();
  async function submit(user,id,name,stream,declared) {
    await start();
    if (!importId.test(id)) throw fail(400,'Invalid import ID.');
    if (jobs.has(id)) {
      const previous=owned(user.id,id);
      if (previous.name!==name || declared>0 && previous.size!==declared) throw conflict();
      if (previous.sourceDigest && declared!==0 && (await readUpload(stream)).sourceDigest!==previous.sourceDigest) throw conflict();
      trace.link(traceKey(previous),'submit');
      return view(previous);
    }
    if (receiving.has(id)) throw fail(409,'Upload in progress.');
    const ext=path.extname(name).slice(1).toLowerCase();
    if (!Object.hasOwn(mime,ext)) throw fail(400,'Unsupported file format.');
    if (declared>courseFileBytes) throw fail(413,'Maximum file size: 50 MB.');
    const pending=[...jobs.values()].filter(j=>!['ready','failed'].includes(j.state));
    if (receiving.size+pending.length>=24 || pending.filter(j=>j.owner===user.id).length+[...receiving.values()].filter(owner=>owner===user.id).length>=4) throw fail(429,'正在准备课件，请稍后再试。 / Please finish pending imports first.');
    receiving.set(id,user.id);
    let created=false;
    const job={id,name,owner:user.id,state:'queued'};
    try {
      await fs.mkdir(directory(id),{mode:0o700});
      created=true;
      const output=await fs.open(file(job,'source'),'wx',0o600);
      let upload;
      try {upload=await readUpload(stream,output);}
      finally {await output.close();}
      await update(job,upload);jobs.set(id,job);trace.link(traceKey(job),'submit');kick();return view(job);
    } catch(e){if(created)await fs.rm(directory(id),{recursive:true,force:true});throw e;}
    finally {receiving.delete(id);}
  }
  async function publish(job) {
    const {id,owner,courseId,name}=job;
    const course=await db.getCourse(owner,courseId);
    if(!isStudyCourse(course)) throw fail(404,'Course not found.');
    const docId='doc_'+id, prefix='DOCFILE#'+docId+'#';
    const ext=path.extname(name).slice(1).toLowerCase(), isPdf=ext==='pdf';
    const input=await fs.readFile(file(job,'source'));
    if (input.length!==job.size || job.sourceDigest && digest(input)!==job.sourceDigest) throw conflict();
    // A lost receipt and a reused client ID look identical until the original is checked.
    async function committed() {
      const header=await db.getDocumentHeader(owner,courseId,docId);
      if (!header) return false;
      if (header.originalFileName!==name || header.originalIsPdf!==isPdf) throw conflict();
      const saved=await db.readMaterial(owner,courseId,prefix+(isPdf?'PDF':'ORIGINAL'));
      const encoded=isPdf ? saved?.dataUrl : saved?.data;
      if (encoded!==(isPdf?'data:application/pdf;base64,':'')+input.toString('base64')) throw conflict();
      return true;
    }
    if (await committed()) return;
    // The document transaction owns cleanup of its unpublished revision only.
    if (!job.publishing) await update(job,{publishing:true});
    const parsed=JSON.parse(await fs.readFile(file(job,'pages.json'),'utf8'));
    const pdf=isPdf?input:await fs.readFile(file(job,'pages.pdf'));
    const pdfName=isPdf?name:name.replace(/\.[^.]+$/,'.pdf');
    const source={name:pdfName,mime:mime.pdf,kind:'pdf',size:pdf.length,dataUrl:'data:application/pdf;base64,'+pdf.toString('base64'),...parsed};
    const original=isPdf?null:{name,mime:mime[ext],data:input.toString('base64')};
    const user=await db.getUser(owner,{consistent:true});
    if(!user) throw fail(404,'Account not found.');
    const record={id:docId,userId:owner,courseId,title:name,text:parsed.text,type:'PDF',uploadedMaterial:true,hasSourcePdf:true,
      sourcePageCount:parsed.pages,sourcePages:parsed.sourcePages,originalFileName:name,originalIsPdf:isPdf};
    await quota.withUpload({...user,paidMembershipExpiresAt:await entitlement?.(owner)},storedBytes(source)+(original?storedBytes(original):0),async()=>{
      const materials = [{id:prefix+'PDF', value:source, concurrency:4}];
      if(original) materials.push({id:prefix+'ORIGINAL', value:original, concurrency:4});
      try { await db.createDocument(record,{courseGuard:course, materials}); }
      catch(e) { if (e.code==='NoteRemoved' || !await committed()) throw e; }
    });
    afterFiling?.(record);
  }
  async function processJob(job) {
    if (job.state==='queued') {
      await update(job,{state:'working'});
      const text=await prepare({directory:directory(job.id),name:job.name,socket});
      const match=resolve(await db.listCourses(job.owner),job.name,text);
      await update(job,{state:match.courseId?'filing':'choose',courseId:match.courseId,reason:match.reason});
    }
    if(job.state==='filing') {await publish(job);await update(job,{state:'ready'});await clearInputs(job).catch(()=>{});}
  }
  async function drain() {
    try {
      for (;;) {
        const job=[...jobs.values()].find(j=>j.state==='queued'||j.state==='filing');
        if (!job) return;
        try {await trace.background('import',traceKey(job),()=>processJob(job));}
        catch(e){await update(job,{state:'failed',error:e.statusCode===409?e.message:'文件处理失败，请检查文件后重新导入。 / Could not prepare this file. Check it and import again.'});await clearInputs(job);}
      }
    } finally {draining=false;}
  }
  function kick(){if(!draining){draining=true;void track(new Promise(resolve=>setImmediate(resolve)).then(drain)).catch(()=>console.error('Class note import failed.'));}}
  async function choose(owner,id,courseId) {
    await start(); const job=owned(owner,id);
    trace.link(traceKey(job),'submit');
    if(job.state!=='choose')return view(job);
    const course=await db.getCourse(owner,courseId);
    if(!isStudyCourse(course))throw fail(404,'Course not found.');
    if (job.state!=='choose'||receiving.has(id))return view(job);
    receiving.set(id,owner);
    try{await update(job,{state:'filing',courseId});kick();return view(job);}finally{receiving.delete(id);}
  }
  async function dismiss(owner,id){
    await start();const job=owned(owner,id);
    if(receiving.has(id)||!['ready','choose','failed'].includes(job.state))throw fail(409,'Import is in progress.');
    receiving.set(id,owner);try{await remove(job);}finally{receiving.delete(id);}
  }
  return {start,submit,choose,dismiss,stop(){clearInterval(cleaner);},async list(owner){await start();return [...jobs.values()].filter(j=>j.owner===owner).map(view);},async status(owner,id){await start();return view(owned(owner,id));}};
}
module.exports={createClassNoteImports,mime};
