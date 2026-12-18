'use strict';
const timing = require("./observation-hooks");
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {Worker} = require('node:worker_threads');
const {resolve} = require('./course-material-routing');
const {courseFileBytes} = require('../public/upload-limits');
const {bytes:storedBytes} = require('./storage-quota');
const fail = (code,message) => Object.assign(new Error(message),{statusCode:code});
const ttl = 24*60*60*1000;
const mime = {pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'};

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
    await fs.rename(tmp,file(job,'status.json'));Object.assign(job,next);
  }
  async function remove(job) {
    await fs.rm(directory(job.id),{recursive:true,force:true});jobs.delete(job.id);
  }
  async function clearInputs(job) {
    await Promise.all(['source','pages.pdf','pages.json'].map(n=>fs.rm(file(job,n),{force:true})));
  }
  async function init() {
    await fs.mkdir(root,{recursive:true,mode:0o700});
    for (const id of await fs.readdir(root)) {
      if (!/^[a-f0-9-]{36}$/.test(id)) continue;
      let job;
      try { job=JSON.parse(await fs.readFile(path.join(directory(id),'status.json'),'utf8')); }
      catch(e){if(e.code!=='ENOENT') throw e;}
      if (!job || expired(job)) {await fs.rm(directory(id),{recursive:true,force:true});continue;}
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
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw fail(400,'Invalid import ID.');
    if (jobs.has(id)) return view(owned(user.id,id));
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
      let size=0;
      try {for await(const chunk of stream){size+=chunk.length;if(size>courseFileBytes)throw fail(413,'Maximum file size: 50 MB.');await output.writeFile(chunk);}}
      finally {await output.close();}
      if (!size) throw fail(400,'Empty file.');
      await update(job,{size});jobs.set(id,job);kick();return view(job);
    } catch(e){if(created)await fs.rm(directory(id),{recursive:true,force:true});throw e;}
    finally {receiving.delete(id);}
  }
  async function publish(job) {
    const {id,owner,courseId,name}=job;
    const course=await db.getCourse(owner,courseId);
    if(!course || course.chatType==='general'||course.name==='Schedule & Deadlines') throw fail(404,'Course not found.');
    const docId='doc_'+id, prefix='DOCFILE#'+docId+'#';
    // A restart between committing the document and marking the job ready is safe.
    if (await db.getDocumentHeader(owner,courseId,docId)) return;
    // A previously interrupted publish can leave parts without a document.
    if(job.publishing) await db.deleteMaterials(owner,courseId,prefix);
    else await update(job,{publishing:true});
    const ext=path.extname(name).slice(1).toLowerCase(), isPdf=ext==='pdf';
    const parsed=JSON.parse(await fs.readFile(file(job,'pages.json'),'utf8'));
    const pdf=await fs.readFile(file(job,isPdf?'source':'pages.pdf'));
    const pdfName=isPdf?name:name.replace(/\.[^.]+$/,'.pdf');
    const source={name:pdfName,mime:mime.pdf,kind:'pdf',size:pdf.length,dataUrl:'data:application/pdf;base64,'+pdf.toString('base64'),...parsed};
    const original=isPdf?null:{name,mime:mime[ext],data:(await fs.readFile(file(job,'source'))).toString('base64')};
    const user=await db.getUser(owner,{consistent:true});
    if(!user) throw fail(404,'Account not found.');
    const record={id:docId,userId:owner,courseId,title:name,text:parsed.text,type:'PDF',uploadedMaterial:true,hasSourcePdf:true,
      sourcePageCount:parsed.pages,sourcePages:parsed.sourcePages,originalFileName:name,originalIsPdf:isPdf};
    await quota.withUpload({...user,paidMembershipExpiresAt:await entitlement?.(owner)},storedBytes(source)+(original?storedBytes(original):0),async()=>{
      try {
        if(original) await db.writeMaterial(owner,courseId,prefix+'ORIGINAL',original,{concurrency:4});
        await db.writeMaterial(owner,courseId,prefix+'PDF',source,{concurrency:4});
        await db.createDocument(record,{courseGuard:course});
      } catch(e){await db.deleteMaterials(owner,courseId,prefix);await db.deleteMaterials(owner,courseId,'DOC#'+docId+'#');throw e;}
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
        try {await timing.worker("import.worker", () => processJob(job));}
        catch(e){await update(job,{state:'failed',error:e.statusCode===409?e.message:'文件处理失败，请检查文件后重新导入。 / Could not prepare this file. Check it and import again.'});await clearInputs(job);}
      }
    } finally {draining=false;}
  }
  function kick(){if(!draining){draining=true;void track(new Promise(resolve=>setImmediate(resolve)).then(()=>timing.detached(drain))).catch(e=>console.error('Class note import:',e.message));}}
  async function choose(owner,id,courseId) {
    await start(); const job=owned(owner,id);
    if(job.state!=='choose')return view(job);
    const course=await db.getCourse(owner,courseId);
    if(!course || course.chatType==='general'||course.name==='Schedule & Deadlines')throw fail(404,'Course not found.');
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
