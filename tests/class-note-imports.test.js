'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
const {StudyBridgeDatabase} = require('../lib/database');
const {createStorageQuota} = require('../lib/storage-quota');
const {createClassNoteImports} = require('../lib/class-note-imports');
const {blankPdf} = require('../lib/course-notes');

test('import once, choose after restart, retain original bytes, isolate owners and reclaim quota', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'sb-class-notes-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const db = new StudyBridgeDatabase();
  db.dynamo = null;
  db.local.file = path.join(dir,'db.json');
  const user = {id:'alice'};
  await db.local.write(state=>{state.users.alice=user;});
  await db.createCourse({id:'c',name:'MEMS301 Sensors',userId:user.id});
  await db.createCourse({id:'other',name:'Other',userId:'bob'});
  const quota = createStorageQuota({db});
  const options = {db,quota,root:path.join(dir,'imports')};
  let service = createClassNoteImports(options);
  async function until(id,state) {
    for(let i=0;i<500;i++){
      const job = await service.status(user.id,id);
      if(job.state === state)return job;
      assert.notEqual(job.state,'failed',JSON.stringify(job));
      await wait(20);
    }
    assert.fail('Timed out waiting for '+state);
  }
  const pdf = Buffer.from(await blankPdf('portrait',3)), id = randomUUID().toUpperCase();
  const upload = name=>service.submit(user,id,name,[pdf],pdf.length);
  await upload('lecture.pdf');
  await until(id,'choose');
  const changed=Buffer.from(pdf);
  changed[changed.length-1]^=1;
  await assert.rejects(service.submit(user,id,'lecture.pdf',[changed],changed.length),{statusCode:409});
  await assert.rejects(upload('different.pdf'),{statusCode:409});
  await assert.rejects(service.status('bob',id),{statusCode:404});
  assert.deepEqual(await service.list('bob'),[]);
  await assert.rejects(service.choose('alice',id,'other'),{statusCode:404});
  service=createClassNoteImports({...options,prepare:()=>assert.fail('Conversion repeated after restart')});
  await service.choose(user.id,id,'c');
  await until(id,'ready');
  await upload('lecture.pdf');
  const docId='doc_'+id;
  const [doc]=await db.listDocuments('alice','c',{summary:true});
  assert.equal(doc.sourcePageCount,3);
  assert.equal(doc.originalIsPdf,true);
  const prefix='DOCFILE#'+docId+'#';
  const stored=await db.readMaterial('alice','c',prefix+'PDF');
  assert.deepEqual(Buffer.from(stored.dataUrl.split(',')[1],'base64'),pdf);
  assert.equal(await db.readMaterial('alice','c',prefix+'ORIGINAL'),null);
  assert.equal((await quota.current(user)).quota.usedBytes,Buffer.byteLength(JSON.stringify(stored)));
  await service.dismiss('alice',id);
  assert.equal((await db.listDocuments('alice','c')).length,1);
  await db.deleteDocument('alice','c',docId);
  assert.equal((await quota.current(user)).quota.usedBytes,0);

  service=createClassNoteImports(options);
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCJkAAAAASUVORK5CYII=','base64');
  const imageId=randomUUID(), key='DOCFILE#doc_'+imageId+'#';
  await service.submit(user,imageId,'MEMS301-example.png',[image],image.length);
  await until(imageId,'ready');
  const original=await db.readMaterial('alice','c',key+'ORIGINAL');
  assert.deepEqual(Buffer.from(original.data,'base64'),image);
  const pages=await db.readMaterial('alice','c',key+'PDF');
  assert.equal(pages.pages,1);
  assert.equal((await quota.current(user)).quota.usedBytes,Buffer.byteLength(JSON.stringify(original))+Buffer.byteLength(JSON.stringify(pages)));
  await service.dismiss('alice',imageId);
  await db.deleteDocument('alice','c','doc_'+imageId);
  assert.equal((await quota.current(user)).quota.usedBytes,0);
  const limited=createClassNoteImports({...options,quota:createStorageQuota({db,limits:{standard:8,plus:8}})});
  const rejected=randomUUID();
  await limited.submit(user,rejected,'MEMS301.pdf',[pdf],pdf.length);
  service=limited;
  assert.match((await until(rejected,'failed')).error,/空间/);
  assert.equal((await db.listDocuments('alice','c')).length,0);
});

test('interrupted filing reconciles the original, never replaces it or revives a deleted note', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sb-note-replay-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const db=new StudyBridgeDatabase(), user={id:'alice'}, id=randomUUID(), docId='doc_'+id;
  db.dynamo=null;
  db.local.file=path.join(dir,'db.json');
  await db.local.write(state=>{state.users.alice=user;});
  await db.createCourse({id:'c',name:'Sensors',userId:user.id});
  const pdf=Buffer.from(await blankPdf('portrait',1)), key='DOCFILE#'+docId+'#PDF';
  const quota=createStorageQuota({db});
  async function recover(bytes=pdf, withPages=true) {
    // Each tree represents a stopped process with its own persisted filing status.
    const root=await fs.mkdtemp(path.join(dir,'queue-')), folder=path.join(root,id);
    await fs.mkdir(folder);
    const job={id,name:'lecture.pdf',owner:user.id,state:'filing',courseId:'c',publishing:true,
      size:bytes.length,updated:Date.now()};
    await fs.writeFile(path.join(folder,'status.json'),JSON.stringify(job));
    await fs.writeFile(path.join(folder,'source'),bytes);
    if(withPages) await fs.writeFile(path.join(folder,'pages.json'),JSON.stringify({text:'Lecture',pages:1,sourcePages:[]}));
    const service=createClassNoteImports({db,quota,root});
    for(let i=0;i<300;i++) {
      const {state}=await service.status(user.id,id);
      if (state==='ready'||state==='failed')return state;
      await wait(10);
    }
    assert.fail('Filing did not settle.');
  }
  const create=db.createDocument.bind(db);
  let commits=0;
  db.createDocument=async (...args)=>{await create(...args);commits++;throw Error('Lost commit receipt');};
  assert.equal(await recover(),'ready');
  assert.equal(await recover(),'ready');
  assert.equal(commits,1);
  const stored=await db.readMaterial(user.id,'c',key);
  assert.equal(await recover(Buffer.from(await blankPdf('landscape',1))),'failed');
  assert.deepEqual(await db.readMaterial(user.id,'c',key),stored);
  db.createDocument=create;
  await db.deleteDocument(user.id,'c',docId);
  assert.equal(await recover(),'failed');
  assert.equal(await db.getDocumentHeader(user.id,'c',docId),null);
  assert.equal(await db.readMaterial(user.id,'c',key),null);
  assert.equal((await quota.current(user)).quota.usedBytes,0);

  // Legacy staging can lack a header. An unreadable retry cannot delete its files.
  await db.writeMaterial(user.id,'c',key,stored);
  assert.equal(await recover(pdf,false),'failed');
  assert.deepEqual(await db.readMaterial(user.id,'c',key),stored);
});

test('recovery never clears another import when a status belongs to the wrong directory', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'sb-note-scope-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const id=randomUUID(), wrong=randomUUID();
  for (const folder of [id,wrong]) {
    await fs.mkdir(path.join(root,folder));
    await fs.writeFile(path.join(root,folder,'status.json'),JSON.stringify({
      id,owner:'alice',name:'lecture.pdf',size:4,updated:Date.now(),state:folder===id?'choose':'failed'
    }));
  }
  const source=path.join(root,id,'source');
  await fs.writeFile(source,'safe');
  const service=createClassNoteImports({root});
  assert.deepEqual((await service.list('alice')).map(job=>job.id),[id]);
  assert.equal(await fs.readFile(source,'utf8'),'safe');
});
