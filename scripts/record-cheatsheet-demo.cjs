const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require(process.env.RECORD_PLAYWRIGHT);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function capture() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'sb-screen-recording-'));
  const out = path.resolve('demo-output');
  await fs.mkdir(out, {recursive:true});
  const child = spawn(process.execPath, ['server.js'], {
    env: {...process.env, NODE_ENV:'test', PORT:'0', STUDYBRIDGE_DB:'local',
      LOCAL_DB_FILE:path.join(scratch,'db.json'), LOCAL_DB_BACKUP_DISABLED:'true',
      REQUIRE_INVITE_CODE:'false', REQUIRE_EMAIL_VERIFICATION:'false',
      SESSION_SECRET:'isolated-cheatsheet-video-recording', OPENAI_API_KEY:'',
      GOOGLE_CLIENT_ID:'', GOOGLE_CLIENT_SECRET:'', SMTP_HOST:''},
    stdio:['ignore','pipe','inherit'],
  });
  let browser;
  try {
    const base = await new Promise((resolve,reject) => {
      const timer=setTimeout(()=>reject(Error('StudyBridge did not start')),18000);
      child.once('error',reject);
      child.once('exit',code=>reject(Error('StudyBridge exited: '+code)));
      child.stdout.on('data',data=>{
        const hit=String(data).match(/localhost:(\d+)/);
        if(hit){clearTimeout(timer); resolve('http://127.0.0.1:'+hit[1]);}
      });
    });
    browser=await chromium.launch();
    const size={width:1600,height:1120};
    const ctx=await browser.newContext({viewport:size,locale:'zh-CN',recordVideo:{dir:scratch,size}});
    const password='Demo-video-local-2026!';
    const user=await ctx.request.post(base+'/api/auth/register',{data:{
      name:'StudyBridge Demo',email:'preview@example.test',password,passwordConfirm:password
    }});
    assert.equal(user.status(),201,await user.text());
    const course=await ctx.request.post(base+'/api/courses',{data:{name:'统计学',term:'Fall 2026'}});
    assert.ok(course.ok(),await course.text());
    const page=await ctx.newPage();
    const recordingStart=Date.now();
    await page.goto(base+'/app?page=tools');
    await page.locator('[data-tool="cheatsheet"]').click();
    const picker=page.locator('#creativeCourse');
    await picker.locator('option',{hasText:'统计学'}).waitFor({state:'attached'});
    await picker.selectOption({label:'统计学'});
    const font=page.locator('#print-fontSize'), cols=page.locator('#print-columns'), margin=page.locator('#print-marginMm');
    const paper=page.locator('.cheatsheet-preview-stage .cheatsheet-sheet');
    const sample=paper.locator('.cheatsheet-sheet-copy');
    await sample.waitFor();
    assert.equal(await sample.evaluate(el=>getComputedStyle(el).color),'rgb(83, 96, 94)');
    await margin.scrollIntoViewIfNeeded();
    await page.mouse.move(22,45);
    await sleep(350);
    const bounds=await Promise.all([font,cols,margin,paper].map(el=>el.boundingBox()));
    console.log('App preview bounds',JSON.stringify(bounds));
    assert.ok(bounds.slice(0,3).every(b=>b && b.y>=0 && b.y+b.height<size.height));
    assert.equal(await sample.evaluate(el=>getComputedStyle(el).opacity),'0');
    await page.evaluate(()=>{
      const cursor=document.createElement('div');
      cursor.setAttribute('aria-hidden','true');
      cursor.style.cssText='position:fixed;left:0;top:0;width:22px;height:27px;pointer-events:none;z-index:2147483647;transform:translate(22px,45px);filter:drop-shadow(0 1px 2px #22413777)';
      cursor.innerHTML='<svg viewBox="0 0 22 27" xmlns="http://www.w3.org/2000/svg"><path d="M2 2L3 23L8 17L13 25L16 23L11 15L20 14Z" fill="#172f28" stroke="white" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.body.append(cursor);
      addEventListener('pointermove',e=>{cursor.style.transform='translate('+e.clientX+'px,'+e.clientY+'px)'},true);
    });
    const start=String((Date.now()-recordingStart)/1000);
    const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
    const move=async el=>{
      const b=await el.boundingBox();
      await page.mouse.move(b.x+b.width*0.5,b.y+b.height*0.48,{steps:26});
    };
    await shot('01-blank'); await sleep(1900);
    await move(font); await sleep(1450);
    assert.equal(await sample.evaluate(el=>getComputedStyle(el).opacity),'1');
    await shot('02-hover');
    await font.click(); await font.press('ControlOrMeta+a'); await font.pressSequentially('12',{delay:165});
    assert.equal(await font.inputValue(),'12');
    await sleep(1450); await shot('03-font');
    await font.press('ArrowUp');
    assert.equal(await font.inputValue(),'12.5');
    await sleep(1300);
    await move(cols); await cols.click(); await cols.press('ArrowUp');
    assert.equal(await cols.inputValue(),'3');
    await sleep(1400); await shot('04-columns');
    assert.equal(await sample.evaluate(el=>getComputedStyle(el).columnCount),'3');
    await move(margin); await margin.click(); await margin.fill('14');
    await sleep(1350); await margin.fill('5');
    assert.equal(await margin.inputValue(),'5');
    await sleep(1480); await shot('05-margins');
    await page.mouse.move(22,45,{steps:26}); await sleep(430);
    assert.equal(await sample.evaluate(el=>getComputedStyle(el).opacity),'0');
    await shot('06-restored'); await sleep(2200);
    const video=page.video();
    await ctx.close();
    const ffmpeg=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-ss',start,'-i',await video.path(),
      '-an','-c:v','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart',
      path.join(out,'StudyBridge_CheatSheet_Live_Demo.mp4')],{stdio:'inherit'});
    assert.equal((await once(ffmpeg,'exit'))[0],0);
    console.log('Captured the actual app with the verified lighter sample and fade-out');
  } finally {
    await browser?.close();
    child.kill();
    await fs.rm(scratch,{recursive:true,force:true});
  }
}
capture().catch(error=>{console.error(error);process.exitCode=1});
