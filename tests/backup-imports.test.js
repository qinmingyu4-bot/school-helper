'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID,createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {setTimeout: wait} = require('node:timers/promises');
const {planImports,prepareRestoredImports} = require('../lib/backup-imports');
const {createClassNoteImports} = require('../lib/class-note-imports');
const {StudyBridgeDatabase} = require('../lib/database');
const {createStorageQuota} = require('../lib/storage-quota');
const {blankPdf} = require('../lib/course-notes');

async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(),'sb-import-drill-'));
  t.after(()=>fs.rm(parent,{recursive:true,force:true}));
  const root = path.join(parent,'class-note-imports');
  const state = {users:{a:{id:'a'},b:{id:'b'}},courses:{c:{id:'c',userId:'a',name:'Sensors'}},documents:{}};
  const pdf = Buffer.from(await blankPdf('portrait',1));
  const pages = JSON.stringify({text:'sample',pages:1,sourcePages:[]});
  async function job(stage, ext='pdf') {
    const id=randomUUID(),dir=path.join(root,id);
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    const source = ext==='pdf'?pdf:Buffer.from('original');
    const record = {id,owner:'a',name:'lecture.'+ext,state:stage,updated:Date.now()-3*86400000,size:source.length};
    if (stage==='filing') {record.courseId='c'; record.publishing=true;}
    const write = (key,bytes) => fs.writeFile(path.join(dir,key),bytes);
    if (stage) await write('status.json',JSON.stringify(record));
    if (stage!=='ready' && stage!=='failed') await write('source',source);
    if (stage==='choose' || stage==='filing') {
      await write('pages.json',pages);
      if (ext!=='pdf') await write('pages.pdf',pdf);
    }
    return {id,dir,record,write};
  }
  return {parent,root,job,state};
}

test('only accepted pending imports are inventoried, with owner and SHA-256 per complete file',async t=>{
  const {root,job,state}=await fixture(t);
  assert.deepEqual(await planImports(root,state),[]);
  await job(null); await job('ready'); await job('failed');
  const queued=await job('queued'),working=await job('working','pptx');
  await working.write('pages.json','incomplete');
  await working.write('pages.pdf','incomplete');
  const selected=await job('choose','docx'), filing=await job('filing');
  const rows=await planImports(root,state);
  const names=(j,extra=[])=>['source','status.json',...extra].map(n=>j.id+'/'+n);
  assert.deepEqual(rows.map(r=>r.name),[...names(queued),...names(working),
    ...names(selected,['pages.json','pages.pdf']),...names(filing,['pages.json'])].sort());
  for (const r of rows) {
    const bytes=await fs.readFile(path.join(root,r.name));
    assert.equal(r.owner,'a');
    assert.equal(r.bytes,bytes.length);
    assert.equal(r.sha256,createHash('sha256').update(bytes).digest('hex'));
  }
  const now=Date.now();
  assert.equal(await prepareRestoredImports(root,state,now),4);
  for (const j of [queued,working,selected,filing]) {
    const restored=JSON.parse(await fs.readFile(path.join(j.dir,'status.json')));
    assert.deepEqual(restored,{...j.record,updated:now,state:j===working?'queued':j.record.state});
  }
});

test('invalid job status, ownership, missing inputs and incomplete prepared pages fail closed',async t=>{
  const {root,job,state}=await fixture(t);
  const j=await job('filing','pptx');
  const status=patch=>j.write('status.json',JSON.stringify({...j.record,...patch}));
  for (const patch of [{id:randomUUID()},{owner:'b'},{owner:'gone'},{state:'unknown'},{size:500},
    {courseId:'missing'},{updated:null},{name:'lecture.exe'}]) {
    await status(patch);
    await assert.rejects(planImports(root,state));
  }
  await j.write('status.json','{');
  await assert.rejects(planImports(root,state));
  await status({});
  await j.write('pages.json','{}');
  await assert.rejects(planImports(root,state));
  await j.write('pages.json',JSON.stringify({text:'test',pages:1,sourcePages:[]}));
  for (const k of ['source','pages.json','pages.pdf','status.json']) {
    const file=path.join(j.dir,k), data=await fs.readFile(file);
    await fs.unlink(file);
    await assert.rejects(planImports(root,state));
    await j.write(k,data);
  }
  await j.write('pages.pdf','not a PDF');
  await assert.rejects(planImports(root,state));
});

test('reject links at the import root, job directory and files',async t=>{
  const {parent,root,job,state}=await fixture(t);
  const j=await job('choose');
  await assert.rejects(planImports(path.parse(root).root,state));
  await assert.rejects(planImports('relative/imports',state));
  await assert.rejects(planImports(root+'/../class-note-imports',state));
  const link=path.join(parent,'link');
  await fs.symlink(root,link,'dir');
  await assert.rejects(planImports(link,state));
  const alias=path.join(root,randomUUID());
  await fs.symlink(j.dir,alias,'dir');
  await assert.rejects(planImports(root,state));
  await fs.unlink(alias);
  const original=path.join(parent,'saved');
  const file=path.join(j.dir,'source');
  await fs.rename(file,original);
  await fs.symlink(original,file);
  await assert.rejects(planImports(root,state));
  await fs.unlink(file);
  await fs.link(original,file);
  await assert.rejects(planImports(root,state));
});

test('expired choose job resumes once after restart and committed filing is not charged twice',async t=>{
  const {parent,root,job,state}=await fixture(t);
  const j=await job('choose');
  const destination=path.join(parent,'isolated');
  for (const {name} of await planImports(root,state)) {
    await fs.mkdir(path.dirname(path.join(destination,name)),{recursive:true});
    await fs.copyFile(path.join(root,name),path.join(destination,name));
  }
  await prepareRestoredImports(destination,state);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(j.dir,'status.json'))),j.record);
  let charges=0;
  function restart(importRoot=destination){
    const db=new StudyBridgeDatabase();
    db.dynamo=null;
    db.local.file=path.join(parent,'db.json');
    const quota=createStorageQuota({db}), original=quota.withUpload;
    quota.withUpload=(...args)=>{charges++;return original(...args);};
    const service=createClassNoteImports({db,quota,root:importRoot,prepare:()=>assert.fail('unexpected conversion')});
    return {db,service};
  }
  async function ready(service) {
    for(let i=0;i<200;i++){
      const result=await service.status('a',j.id);
      if(result.state==='ready')return;
      assert.notEqual(result.state,'failed');
      await wait(10);
    }
    assert.fail('import did not finish');
  }
  const {db,service}=restart();
  await db.local.write(s=>Object.assign(s,state));
  assert.equal((await service.status('a',j.id)).state,'choose');
  await assert.rejects(service.choose('b',j.id,'c'),{statusCode:404});
  await Promise.all([service.choose('a',j.id,'c'),service.choose('a',j.id,'c')]);
  await ready(service);
  await service.submit(state.users.a,j.id,'lecture.pdf',[],0);
  assert.equal((await db.listDocuments('a','c')).length,1);
  assert.equal(charges,1);
  // Simulate the crash window between durable document commit and marking ready.
  const second=path.join(parent,'isolated-again');
  await fs.cp(root,second,{recursive:true});
  await fs.writeFile(path.join(second,j.id,'status.json'),JSON.stringify({...j.record,state:'filing',courseId:'c',publishing:true}));
  await prepareRestoredImports(second,await db.local.load());
  const saved=await db.readMaterial('a','c','DOCFILE#doc_'+j.id+'#PDF');
  const next=restart(second);
  await ready(next.service);
  assert.equal(charges,1);
  assert.equal((await next.db.listDocuments('a','c')).length,1);
  assert.deepEqual(await next.db.readMaterial('a','c','DOCFILE#doc_'+j.id+'#PDF'),saved);
});

test('an interrupted conversion resumes from source only and awaits its owner after restoration',async t=>{
  const {parent,root,job,state}=await fixture(t);
  const j=await job('working','docx');
  await j.write('pages.json','partial');
  await j.write('pages.pdf','partial');
  const restored=path.join(parent,'restored');
  for(const {name} of await planImports(root,state)) {
    await fs.mkdir(path.dirname(path.join(restored,name)),{recursive:true});
    await fs.copyFile(path.join(root,name),path.join(restored,name));
  }
  await prepareRestoredImports(restored,state);
  const db=new StudyBridgeDatabase();
  db.dynamo=null;
  db.local.file=path.join(parent,'db.json');
  await db.local.write(s=>Object.assign(s,state));
  let conversions=0;
  const service=createClassNoteImports({db,root:restored,quota:createStorageQuota({db}),
    async prepare({directory}) {
      conversions++;
      assert.deepEqual((await fs.readdir(directory)).sort(),['source','status.json']);
      assert.equal(await fs.readFile(path.join(directory,'source'),'utf8'),'original');
      await fs.writeFile(path.join(directory,'pages.pdf'),await blankPdf('portrait',1));
      await fs.writeFile(path.join(directory,'pages.json'),JSON.stringify({text:'new',pages:1,sourcePages:[]}));
      return 'new';
    }});
  for(let i=0;i<200;i++){
    const result=await service.status('a',j.id);
    assert.notEqual(result.state,'failed');
    if(result.state==='choose')break;
    await wait(10);
  }
  assert.equal((await service.status('a',j.id)).state,'choose');
  assert.deepEqual(await service.list('b'),[]);
  assert.equal(conversions,1);
  assert.equal((await planImports(restored,state)).length,4);
});
