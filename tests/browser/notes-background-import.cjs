'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
const {chromium} = require(process.env.NOTES_PLAYWRIGHT_MODULE || 'playwright');
const Presentation = require('pptxgenjs');
const {Document,Packer,Paragraph} = require('docx');
const {PDFDocument} = require('pdf-lib');

async function run(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sb-notes-concurrent-'));
  const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0',NODE_ENV:'test',
    LOCAL_DB_FILE:path.join(dir,'db.json'),STUDYBRIDGE_DB:'local',LOCAL_DB_BACKUP_DISABLED:'true',
    REQUIRE_INVITE_CODE:'false',REQUIRE_EMAIL_VERIFICATION:'false',SESSION_SECRET:'notes-integration-sample',
    OPENAI_API_KEY:'',SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:''},stdio:['ignore','pipe','inherit']});
  let browser;
  try{
    const base=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Server did not start')),15000);
      let out='';server.stdout.on('data',b=>{out+=b;const m=/http:\/\/localhost:(\d+)/.exec(out);if(m){clearTimeout(timer);resolve('http://127.0.0.1:'+m[1]);}});
    });
    browser=await chromium.launch({channel:'chrome',args:['--no-sandbox']});
    async function learner(id){
      const context=await browser.newContext({baseURL:base,viewport:{width:1280,height:900}});
      const r=context.request, password='Class-Notes-2026!';
      const signed=await r.post('/api/auth/register',{data:{name:id,email:id+'@example.test',password,passwordConfirm:password}});
      assert.equal(signed.status(),201,await signed.text());
      const response=await r.post('/api/courses',{data:{name:'MEMS301 Sensors'}});
      assert.equal(response.status(),201,await response.text());
      return {context,r,course:(await response.json()).course};
    }
    const first=await learner('notes-a'), second=await learner('notes-b');
    for(const [width,touch] of [[1440,false],[1180,true]]) {
      const context=await browser.newContext({baseURL:base,storageState:await first.context.storageState(),
        viewport:{width,height:820},hasTouch:touch,isMobile:touch});
      try {
        const ui=await context.newPage();
        await ui.goto(base+'/app?page=community');
        const sidebar=ui.locator('.app-shell > .sidebar');
        // Navigation replaces the app shell. Resolve and measure the live sidebar in one browser task.
        const edge=()=>ui.evaluate(()=>{
          const r=document.querySelector('.app-shell > .sidebar').getBoundingClientRect();
          return {left:r.left,width:r.width,scrollX:window.scrollX};
        });
        await sidebar.locator('[data-page=community][aria-current=page]').waitFor();
        const expected=await edge();
        assert.ok(expected.width>150 && expected.left===0);
        for(const section of ['classmates','schedule','tools']){
          await sidebar.locator('[data-page='+section+']').click();
          await sidebar.locator('[data-page='+section+'][aria-current=page]').waitFor();
          assert.deepEqual(await edge(),expected,`Sidebar on ${section} at ${width}px`);
        }
        for(const tool of ['notes','docs','sheets','slides','images','notes']){
          await ui.locator('.tools-tabs [data-tool='+tool+']').click();
          await ui.locator('.tools-tabs [data-tool='+tool+'][aria-pressed=true]').waitFor();
          if(tool==='notes')await ui.locator('#courseNotesSlot .course-notes').waitFor();
          assert.deepEqual(await edge(),expected,`Sidebar in ${tool} at ${width}px`);
        }
      } finally {await context.close();}
    }
    const page=await first.context.newPage();
    // Mount the shipped editor against the real HTTP session and static PDF.js assets.
    await page.route('**/notes-integration',r=>r.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/course-notes.css"><div id="courseNotesSlot"></div><script src="/course-notes-model.js"></script><script src="/course-notes.js"></script>'}));
    await page.goto(base+'/notes-integration');
    const another=await first.r.post('/api/courses',{data:{name:'Calculus'}});
    assert.equal(another.status(),201);
    const otherCourse=(await another.json()).course;
    const mountEditor=()=>page.evaluate(async ([course,otherCourse])=>{
      window.StudyBridgeI18n={getLanguage:()=>'en'};
      const api=async(url,options={})=>{
        const res=await fetch(url,{method:options.method,headers:{'Content-Type':'application/json'},body:JSON.stringify(options.body)});
        const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error),{status:res.status});return data;
      };
      await window.StudyBridgeCourseNotes.mount({courseId:course.id,courses:[course,otherCourse],userId:course.userId,api});
    },[first.course,otherCourse]);
    await mountEditor();
    const pdfRequests=[];
    const blockPdf=async route=>{pdfRequests.push(route.request().url());await route.abort();};
    await page.route('**/vendor/pdfjs/**',blockPdf);
    await page.route('**/note-source/**',blockPdf);
    const createUrl='**/api/courses/'+first.course.id+'/notes';
    // Block creation before the server even receives it. The first stroke
    // must already be visible and durable under the eventual notebook ID.
    let releaseCreation;
    const gate=new Promise(resolve=>{releaseCreation=resolve;});
    await page.route(createUrl,async route=>{await gate;await route.fetch();await route.abort();},{times:1});
    await page.evaluate(()=>{
      document.addEventListener('click',e=>{
        if(e.target.closest('[data-note=new-blank]')) window.newBlankClick=performance.now();
      },{capture:true,once:true});
    });
    await page.locator('[data-note=new-blank]').click();
    await page.waitForFunction(()=>!document.querySelector('.note-work').hidden && !document.querySelector('[data-mode=pen]').disabled);
    const writableMs=await page.evaluate(()=>performance.now()-window.newBlankClick);
    const pendingId=await page.locator('[data-document]').inputValue();
    const paper=page.locator('svg.note-ink');
    await paper.scrollIntoViewIfNeeded();
    const contact=await paper.evaluate(el=>{const rect=el.getBoundingClientRect(),scroll=el.closest('.note-scroll').getBoundingClientRect();return {x:Math.max(rect.x,scroll.x)+55,y:Math.max(rect.y,scroll.y)+50};});
    await page.mouse.move(contact.x,contact.y);await page.mouse.down();await page.mouse.move(contact.x+35,contact.y+8,{steps:4});await page.mouse.up();
    assert.ok(await page.evaluate(id=>Object.keys(localStorage).some(key=>key.endsWith('.'+id+'.1') && JSON.parse(localStorage[key]).items.some(item=>item.type==='pen')),pendingId));
    assert.equal((await (await first.r.get('/api/courses/'+first.course.id+'/documents?summary=1')).json()).documents.filter(d=>d.blankNote).length,0);
    console.log('Click to writable blank paper before any server creation: '+Math.round(writableMs)+' ms');
    // Commit but lose the reply, then recover the same page after a reload.
    releaseCreation();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('not confirmed'));
    page.once('dialog',dialog=>dialog.accept());
    await page.reload();await mountEditor();
    const openAt=performance.now();
    await page.locator('[data-picker-toggle=document]').click();
    await page.locator('[data-picker-option=document][data-value="'+pendingId+'"]').click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Local draft restored'));
    await page.locator('[data-note=save]').click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Saved to cloud'));
    const recovered=await (await first.r.get('/api/courses/'+first.course.id+'/notes/'+pendingId+'?page=1')).json();
    assert.ok(recovered.items.some(item=>item.type==='pen'),'Offline stroke saved to the original page');
    await page.locator('[data-note=add-page]').click();
    await page.waitForFunction(()=>document.querySelector('[data-page]').value==='2' && !document.querySelector('[data-note=prev]').disabled);
    const blankId=await page.locator('[data-document]').inputValue();
    const docs=(await (await first.r.get('/api/courses/'+first.course.id+'/documents?summary=1')).json()).documents;
    assert.equal(docs.filter(doc=>doc.blankNote).length,1,'retry must reopen the same committed notebook');
    assert.deepEqual(pdfRequests,[],'blank notebooks open and add pages without PDF renderer or source requests');
    console.log('Blank retry and opening page two: '+Math.round(performance.now()-openAt)+' ms');
    await page.unroute('**/vendor/pdfjs/**',blockPdf);
    await page.unroute('**/note-source/**',blockPdf);
    // Hold both list replies. The second switch and cached notebook must be
    // usable before either reply is released, even when replies arrive out of order.
    let releaseOther, releaseFirst;
    const otherGate=new Promise(resolve=>{releaseOther=resolve;});
    const firstGate=new Promise(resolve=>{releaseFirst=resolve;});
    const listUrl=id=>'**/api/courses/'+id+'/documents?summary=1';
    await page.route(listUrl(otherCourse.id),async route=>{await otherGate;await route.fulfill({json:{documents:[{id:'other-only',title:'Another course',hasSourcePdf:true}]}});},{times:1});
    await page.route(listUrl(first.course.id),async route=>{await firstGate;await route.continue();},{times:1});
    async function chooseCourse(id){
      await page.locator('[data-picker-toggle=course]').click();
      await page.locator('[data-picker-option=course][data-value="'+id+'"]').click({timeout:4000});
    }
    const otherRequest=page.waitForRequest(listUrl(otherCourse.id));
    await chooseCourse(otherCourse.id);await otherRequest;
    assert.equal(await page.locator('.note-work').isHidden(),true);
    assert.equal(await page.locator('[data-picker-toggle=course]').isEnabled(),true);
    const firstRequest=page.waitForRequest(listUrl(first.course.id));
    const backAt=performance.now();
    await chooseCourse(first.course.id);await firstRequest;
    await page.locator('[data-picker-toggle=document]').click({timeout:4000});
    await page.locator('[data-picker-option=document][data-value="'+blankId+'"]').click({timeout:4000});
    await page.waitForFunction(()=>!document.querySelector('.note-work').hidden && !document.querySelector('[data-note=save]').disabled);
    console.log('Return to cached course and reopen notebook with both list replies held: '+Math.round(performance.now()-backAt)+' ms');
    const currentFinished=page.waitForEvent('requestfinished',req=>req.url().includes(first.course.id+'/documents?summary'));
    releaseFirst();await currentFinished;
    const oldFinished=page.waitForEvent('requestfinished',req=>req.url().includes(otherCourse.id+'/documents?summary'));
    releaseOther();await oldFinished;
    assert.equal(await page.locator('[data-document]').inputValue(),blankId);
    assert.equal(await page.locator('[data-document] option[value="other-only"]').count(),0);
    await page.locator('[data-note=next]').click();
    await page.waitForFunction(()=>document.querySelector('[data-page]').value==='2');
    const slides=new Presentation();
    for(let n=0;n<80;n++)slides.addSlide().addText('MEMS301 / Lecture '+(n+1),{x:1,y:1,w:6,h:1});
    const deck=await slides.write({outputType:'nodebuffer'});
    const word=await Packer.toBuffer(new Document({sections:[{children:Array.from({length:30},(_,n)=>new Paragraph({pageBreakBefore:n>0,text:'MEMS301 / Syllabus '+(n+1)}))}]}));
    const wordId=randomUUID();
    const start=performance.now();
    const [accepted]=await Promise.all([
      second.r.post('/api/note-imports/'+wordId+'?name=MEMS301-outline.docx',{data:word,headers:{'content-type':'application/octet-stream'}}),
      page.locator('[data-upload]').setInputFiles({name:'MEMS301-slides.pptx',mimeType:'application/octet-stream',buffer:deck})
    ]);
    assert.equal(accepted.status(),202,await accepted.text());
    await page.locator('[data-note=prev]').click();
    await page.waitForFunction(()=>document.querySelector('[data-page]').value==='1' && !document.querySelector('[data-note=save]').disabled);
    const ink=page.locator('svg.note-ink');await ink.scrollIntoViewIfNeeded();
    const point=await ink.evaluate(el=>{const r=el.getBoundingClientRect(), panel=el.closest('.note-scroll').getBoundingClientRect();return {x:Math.max(0,panel.x,r.x)+80,y:Math.max(0,panel.y,r.y)+40};});
    await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+60,point.y+10,{steps:5});await page.mouse.up();
    await page.locator('[data-note=save]').click();
    const blank='/api/courses/'+first.course.id+'/notes/'+blankId+'?page=1';
    const durations=[];
    for(let n=0;n<450;n++){
      const tick=performance.now();const response=await first.r.get(blank);
      const saved=await response.json();durations.push(performance.now()-tick);
      if(saved.items.length && await page.locator('[data-import-action=open]').count())break;
      await wait(100);
    }
    assert.ok((await (await first.r.get(blank)).json()).items.some(item=>item.type==='pen'),'Original blank notebook retained the stroke');
    assert.equal(await page.locator('[data-document]').inputValue(),blankId);
    const downloaded=page.waitForEvent('download');
    await page.locator('[data-note=pdf]').click();
    const exported=await PDFDocument.load(await fs.readFile(await (await downloaded).path()));
    assert.equal(exported.getPageCount(),2);
    assert.ok(exported.getPages()[0].node.Contents(),'PDF export contains the saved ink');

    const open=page.locator('[data-import-action=open]'), slideId=await open.getAttribute('data-import-id');
    assert.equal(await page.locator('[data-document] option[value="doc_'+slideId+'"]').count(),1,'New material is listed while the notebook stays open');
    await open.click();
    await page.waitForFunction(()=>document.querySelector('[data-total]').textContent.includes('80') && !document.querySelector('[data-note=save]').disabled);
    const firstWritable=Math.round(performance.now()-start);
    assert.ok(await page.locator('[data-download-original]').getAttribute('href'));
    async function verify(account,id,source,count){
      const root='/api/courses/'+account.course.id, doc='doc_'+id;
      const original=await account.r.get(root+'/note-original/'+doc);
      assert.equal(original.status(),200);
      assert.deepEqual(await original.body(),source);
      const pdf=await account.r.get(root+'/note-source/'+doc);
      assert.equal((await PDFDocument.load(await pdf.body())).getPageCount(),count);
      const notes=root+'/notes/'+doc+'?page='+count;
      const items=[{type:'text',x:.2,y:.3,width:.02,color:'#112233',text:'Review'}];
      assert.equal((await account.r.put(notes,{data:{version:0,items}})).status(),200);
      assert.deepEqual((await (await account.r.get(notes)).json()).items,items);
      assert.equal((await (account===first?second:first).r.get(root+'/note-original/'+doc)).status(),404);
    }
    await verify(first,slideId,deck,80);
    for(let n=0;n<450;n++){
      const job=await (await second.r.get('/api/note-imports/'+wordId)).json();
      assert.notEqual(job.state,'failed',JSON.stringify(job));if(job.state==='ready')break;await wait(100);
    }
    await verify(second,wordId,word,30);
    // A rejected save must leave the annotated page selected and editable.
    const openedSlide='/api/courses/'+first.course.id+'/notes/doc_'+slideId+'?page=1';
    await page.route('**'+openedSlide,async route=>{
      if(route.request().method()==='PUT')await route.fulfill({status:503,json:{error:'Save temporarily unavailable'}});
      else await route.continue();
    });
    await ink.scrollIntoViewIfNeeded();
    await ink.click({position:{x:40,y:35}});
    const writePoint=await ink.boundingBox();
    await page.mouse.move(writePoint.x+45,writePoint.y+45);await page.mouse.down();
    await page.mouse.move(writePoint.x+75,writePoint.y+60,{steps:4});await page.mouse.up();
    await chooseCourse(otherCourse.id);
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Save temporarily unavailable'));
    assert.equal(await page.locator('[data-course]').inputValue(),first.course.id);
    assert.equal(await page.locator('[data-document]').inputValue(),'doc_'+slideId);
    // Even with a failed write on the old page, the next sheet accepts ink.
    await page.locator('[data-note=new-blank]').click();
    await page.waitForFunction(()=>document.querySelector('[data-document]').value.startsWith('doc_blank_') &&
      !document.querySelector('[data-mode=pen]').disabled);
    const nextBlank=await page.locator('[data-document]').inputValue();
    assert.notEqual(nextBlank,blankId);
    await ink.click({position:{x:50,y:45}});
    await page.locator('[data-note=save]').click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Saved to cloud'));
    const nextPath='/api/courses/'+first.course.id+'/notes/'+nextBlank+'?page=1';
    const nextItems=(await (await first.r.get(nextPath)).json()).items;
    assert.equal(nextItems.length,1);
    assert.equal(nextItems[0].type,'pen');
    await page.unroute('**'+openedSlide);
    const retried=page.waitForResponse(res=>res.url().endsWith(openedSlide) && res.request().method()==='PUT' && res.ok());
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await retried;
    assert.deepEqual((await (await first.r.get(nextPath)).json()).items,nextItems);
    await chooseCourse(otherCourse.id);
    await page.waitForFunction(()=>document.querySelector('.note-work').hidden);
    assert.ok((await (await first.r.get(openedSlide)).json()).items.some(item=>item.type==='pen'));
    // Select from the actual picker, add a page, and change the entire notebook.
    await page.locator('[data-note=paper-new]').click();
    const picker=page.locator('dialog[data-paper-dialog][open]');
    assert.equal(await picker.locator('[data-paper-choice]').count(),5);
    await picker.locator('[data-paper-choice=grid]').click();
    await page.waitForFunction(()=>!document.querySelector('.note-work').hidden &&
      document.querySelector('[data-document]').selectedOptions[0]?.dataset.paper==='grid');
    const gridId=await page.locator('[data-document]').inputValue();
    const gridRoot='/api/courses/'+otherCourse.id+'/notes/'+gridId;
    await page.locator('[data-note=add-page]').click();
    await page.waitForFunction(()=>document.querySelector('[data-page]').value==='2');
    const hasRules=()=>page.locator('.note-sheet canvas').evaluate(canvas=>{
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      return pixels.some((value,index)=>index%4===0 && value<248);
    });
    assert.ok(await hasRules());
    await ink.click({position:{x:60,y:50}});
    await page.locator('[data-note=save]').click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Saved to cloud'));
    const marks=(await (await first.r.get(gridRoot+'?page=2')).json()).items;
    assert.equal(marks.length,1);
    await page.locator('.note-navigation summary').click();
    await page.locator('[data-note=paper-change]').click();
    await picker.locator('[data-paper-choice=cornell]').click();
    await page.waitForFunction(()=>document.querySelector('[data-document]').selectedOptions[0]?.dataset.paper==='cornell' &&
      !document.querySelector('[data-note=save]').disabled);
    assert.equal(await page.locator('[data-page]').inputValue(),'2');
    assert.deepEqual((await (await first.r.get(gridRoot+'?page=2')).json()).items,marks);
    const docsAfter=(await (await first.r.get('/api/courses/'+otherCourse.id+'/documents?summary=1')).json()).documents;
    assert.equal(docsAfter.find(doc=>doc.id===gridId).paperTemplate,'cornell');
    const download=page.waitForEvent('download');
    await page.locator('[data-note=pdf]').click();
    const file=await download;
    const paperPdf=await PDFDocument.load(await fs.readFile(await file.path()));
    assert.equal(paperPdf.getPageCount(),2);
    const {PDFName}=require('pdf-lib');
    assert.ok(paperPdf.getPage(0).node.Resources().lookup(PDFName.of('XObject')).keys().length>=1);
    assert.ok(paperPdf.getPage(1).node.Resources().lookup(PDFName.of('XObject')).keys().length>=2);
    await page.locator('[data-note=new-blank]').click();
    await page.waitForFunction(id=>document.querySelector('[data-document]').value!==id &&
      document.querySelector('[data-document]').selectedOptions[0]?.dataset.paper==='grid',gridId);
    // Reopen using a fresh document summary and confirm the PNG contains the paper itself.
    await page.reload(); await mountEditor(); await chooseCourse(otherCourse.id);
    await page.locator('[data-picker-toggle=document]').click();
    await page.locator('[data-picker-option=document][data-value="'+gridId+'"]').click();
    await page.waitForFunction(()=>!document.querySelector('.note-work').hidden &&
      document.querySelector('[data-document]').selectedOptions[0]?.dataset.paper==='cornell');
    assert.ok(await hasRules());
    await page.locator('.note-navigation summary').click();
    const imageDownload=page.waitForEvent('download');
    await page.locator('[data-note=image]').click();
    const bitmap=await imageDownload;
    const encoded=(await fs.readFile(await bitmap.path())).toString('base64');
    assert.ok(await page.evaluate(async png=>{
      const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+png)).blob());
      const canvas=document.createElement('canvas');
      canvas.width=image.width;canvas.height=image.height;
      const g=canvas.getContext('2d');g.drawImage(image,0,0);
      // Page one has no handwriting. Visible guides must come from its paper.
      return g.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===0 && v<248);
    },encoded));
    // A stale local draft cannot bring back a deleted notebook. It takes an
    // explicit confirmation to publish the strokes under a new request ID.
    const courseBase='/api/courses/'+first.course.id;
    const requestId=require('node:crypto').randomUUID();
    const original=await first.r.post(courseBase+'/notes',{data:{requestId,title:'Removed notebook'}});
    assert.equal(original.status(),201);
    const removed=(await original.json()).document;
    assert.equal((await first.r.delete(courseBase+'/documents/'+removed.id)).status(),200);
    await page.evaluate(({removed,requestId,strokeItems})=>{
      const key=[removed.userId,removed.courseId,removed.id].join('.');
      localStorage.setItem('studybridge.pending-blank.'+key,JSON.stringify({...removed,requestId}));
      localStorage.setItem('studybridge.notes.'+key+'.1',JSON.stringify({version:0,items:strokeItems}));
    },{removed,requestId,strokeItems:recovered.items});
    await page.reload();await mountEditor();
    await page.locator('[data-picker-toggle=document]').click();
    await page.locator('[data-picker-option=document][data-value="'+removed.id+'"]').click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Notebook deleted'));
    const clickSave=async accept=>{
      let prompted=false;
      page.once('dialog',async dialog=>{prompted=true;await (accept?dialog.accept():dialog.dismiss());});
      await page.locator('[data-note=save]').click();
      assert.ok(prompted);
    };
    await clickSave(false);
    assert.equal(await page.locator('[data-document]').inputValue(),removed.id);
    await clickSave(true);
    await page.waitForFunction(old=>document.querySelector('[data-document]').value!==old &&
      document.querySelector('[role=status]').textContent.includes('Saved to cloud'),removed.id);
    const copyId=await page.locator('[data-document]').inputValue();
    assert.equal((await first.r.get(courseBase+'/notes/'+removed.id+'?page=1')).status(),404);
    const copy=await (await first.r.get(courseBase+'/notes/'+copyId+'?page=1')).json();
    assert.deepEqual(copy.items,recovered.items);
    durations.sort((a,b)=>a-b);
    console.log(JSON.stringify({pptxBytes:deck.length,docxBytes:word.length,pptxPages:80,docxPages:30,selectToWritableMs:firstWritable,
      noteReads:durations.length,noteReadP95Ms:Math.round(durations[Math.ceil(.95*durations.length)-1])}));
  }finally{
    await browser?.close();
    if(server.exitCode===null){const stopped=once(server,'exit');server.kill();await stopped;}
    await fs.rm(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
