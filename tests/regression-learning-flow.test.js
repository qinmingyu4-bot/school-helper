'use strict';
// These tests use the application storage and import modules directly. No
// server, credentials, provider calls, or real account data are required.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
const {StudyBridgeDatabase} = require('../lib/database');
const {createStorageQuota} = require('../lib/storage-quota');
const {createClassNoteImports} = require('../lib/class-note-imports');
const {create: createNotes, blankPdf} = require('../lib/course-notes');
const {DEFAULT_ID} = require('../public/course-conversations');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-learning-flow-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'state.json');
  function reopen() {
    const db = new StudyBridgeDatabase();
    assert.equal(db.mode, 'local');
    db.local.file = file;
    return db;
  }
  const db = reopen();
  for (const id of ['alice', 'bob']) {
    await db.createUser({id, name:id, email:id+'@example.invalid', profile:{sbId:'sb03'+id}});
  }
  for (const [userId,id,name] of [
    ['alice','math','Calculus'], ['alice','history','History'], ['bob','other','Calculus']
  ]) await db.createCourse({userId,id,name});
  return {db, reopen, dir};
}

test('03 learning: A to B to A preserves each thread, private chat attachment and second account across reopen',async t=>{
  const {db,reopen} = await fixture(t);
  const thread = await db.createConversation('alice','math','Practice');
  const attachment = [{kind:'text',name:'limits.txt',text:'f(x) = x²'}];
  const ref = await db.saveChatAttachments('alice','math','question',attachment);
  await db.createMessage({id:'question',userId:'alice',courseId:'math',role:'user',content:'求导',attachmentRef:ref});
  await db.createMessage({id:'answer',userId:'alice',courseId:'math',role:'assistant',content:'2x'});
  await db.createMessage({id:'practice',userId:'alice',courseId:'math',role:'user',content:'练习题',conversationId:thread.id});
  await db.createMessage({id:'history',userId:'alice',courseId:'history',role:'user',content:'年代'});
  await db.createMessage({id:'other',userId:'bob',courseId:'other',role:'user',content:'积分'});

  for (const store of [db,reopen()]) {
    const chat = async (u,c,id=DEFAULT_ID) => (await store.listMessages(u,c,80,id)).map(m=>m.content);
    assert.deepEqual((await store.listCourses('alice')).map(c=>c.id).sort(),['history','math']);
    assert.deepEqual((await store.listCourses('bob')).map(c=>c.id),['other']);
    assert.deepEqual(await chat('alice','math'),['求导','2x']);
    assert.deepEqual(await chat('alice','history'),['年代']);
    assert.deepEqual(await chat('alice','math',thread.id),['练习题']);
    assert.deepEqual(await chat('alice','math'),['求导','2x']);
    assert.deepEqual(await chat('bob','other'),['积分']);
    assert.equal(await store.getCourse('bob','math'),null);
    assert.equal(await store.getConversation('bob','math',thread.id),null);
    assert.deepEqual(await chat('bob','math'),[]);
    assert.deepEqual(await chat('alice','other'),[]);
    assert.deepEqual(await store.readMaterial('alice','math',ref),attachment);
    assert.equal(await store.readMaterial('alice','history',ref),null);
    assert.equal(await store.readMaterial('bob','math',ref),null);
  }
});

test('03 learning: import PDF, annotate, reopen and delete without cross-account edits or residual storage',async t=>{
  const {db,reopen,dir} = await fixture(t);
  const alice = await db.getUser('alice');
  const quota = createStorageQuota({db});
  const imports = createClassNoteImports({db,quota,root:path.join(dir,'imports')});
  const pdf = Buffer.from(await blankPdf('portrait',2));
  const id = '00000000-0000-4000-8000-000000000003', doc = 'doc_'+id, key = 'DOCFILE#'+doc+'#PDF';
  async function until(state) {
    for(let n=0;n<500;n++) {
      const status = await imports.status(alice.id,id);
      assert.notEqual(status.state,'failed',status.error);
      if(status.state===state)return;
      await wait(20);
    }
    assert.fail('Import did not reach '+state);
  }
  await imports.submit(alice,id,'lecture.pdf',[pdf],pdf.length);
  await until('choose');
  await assert.rejects(imports.choose('bob',id,'other'),{statusCode:404});
  await assert.rejects(imports.choose('alice',id,'other'),{statusCode:404});
  await imports.choose(alice.id,id,'math');
  await until('ready');
  await imports.dismiss('alice',id);
  const used = (await quota.current(alice)).quota.usedBytes;
  assert.ok(used>0);
  const items = [{type:'pen',color:'#123456',width:0.003,points:[[0.1,0.2],[0.3,0.4]]}];
  await createNotes(db).save('alice','math',doc,2,{version:0,items});

  const restarted = reopen(), notes = createNotes(restarted);
  assert.deepEqual((await restarted.listDocuments('alice','math')).map(d=>d.id),[doc]);
  assert.deepEqual(await restarted.listDocuments('alice','history'),[]);
  assert.deepEqual(await restarted.listDocuments('bob','math'),[]);
  assert.equal(await restarted.readMaterial('bob','math',key),null);
  assert.deepEqual((await notes.readAll('bob','math',doc)).pages,[]);
  await assert.rejects(notes.save('bob','math',doc,2,{version:0,items}),{statusCode:404});
  await assert.rejects(notes.save('alice','math',doc,2,{version:0,items:[]}),{statusCode:409});
  await restarted.deleteDocument('bob','math',doc);
  await restarted.deleteDocument('alice','history',doc);

  const afterWrongDelete = reopen();
  const source = await afterWrongDelete.readMaterial('alice','math',key);
  assert.deepEqual(Buffer.from(source.dataUrl.split(',')[1],'base64'),pdf);
  assert.equal((await afterWrongDelete.getDocumentHeader('alice','math',doc)).sourcePageCount,2);
  assert.deepEqual((await createNotes(afterWrongDelete).readAll('alice','math',doc)).pages,[{page:2,version:1,items}]);
  assert.equal((await createStorageQuota({db:afterWrongDelete}).current(alice)).quota.usedBytes,used);
  await afterWrongDelete.deleteDocument('alice','math',doc);

  const final = reopen();
  assert.deepEqual(await final.listDocuments('alice','math'),[]);
  assert.equal(await final.readMaterial('alice','math',key),null);
  assert.deepEqual((await createNotes(final).readAll('alice','math',doc)).pages,[]);
  assert.equal((await createStorageQuota({db:final}).current(alice)).quota.usedBytes,0);
  assert.equal((await final.getCourse('bob','other')).name,'Calculus');
});
